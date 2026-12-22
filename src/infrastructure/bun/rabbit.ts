import { isIP } from "node:net";
import { AMQPClient } from "@cloudamqp/amqp-client";

const enabled = /^(true|1|on|yes)$/i;

export function rabbitPublisher(
	env: Record<string, string | undefined>,
): ((topic: string, data: string) => Promise<void>) | undefined {
	if (!enabled.test(env.RABBITMQ_ENABLED ?? "")) return undefined;

	const {
		RABBITMQ_HOST: host,
		RABBITMQ_PORT: portSetting = "5672",
		RABBITMQ_USER: user,
		RABBITMQ_PASSWORD: password,
		RABBITMQ_VHOST: vhost = "/",
		RABBITMQ_USE_SSL: useSsl,
	} = env;
	const protocol = enabled.test(useSsl ?? "") ? "amqps" : "amqp";
	const port = Number(portSetting);
	let connection: AMQPClient | undefined;
	let pending: Promise<AMQPClient> | undefined;
	let publishing = 0;

	async function connect() {
		if (!host || !user || !password) {
			throw new Error("RabbitMQ requires RABBITMQ_HOST, RABBITMQ_USER and RABBITMQ_PASSWORD");
		}
		if (!Number.isInteger(port) || port < 1 || port > 65535) {
			throw new Error("RABBITMQ_PORT must be a valid TCP port");
		}
		const url = `${protocol}://${encodeURIComponent(user)}:${encodeURIComponent(password)}@localhost:${port}/${encodeURIComponent(vhost)}?heartbeat=15`;
		// The client forwards these options to both TCP and TLS sockets.
		const socketOptions = { host, servername: isIP(host) ? "" : host, ca: undefined };
		const client = new AMQPClient(url, socketOptions);
		try {
			await client.connect();
			connection = client;
			return client;
		} catch {
			client.socket?.destroy();
			throw new Error("Could not connect to RabbitMQ");
		}
	}

	function reconnect() {
		pending ??= connect().finally(() => {
			pending = undefined;
		});
		return pending;
	}

	return async (topic, data) => {
		const client = connection && !connection.closed ? connection : await reconnect();
		if (++publishing === 1) client.socket?.ref();
		try {
			const channel = await client.channel();
			try {
				await channel.exchangeDeclare(topic, "direct", { durable: true, autoDelete: false });
				await channel.queueDeclare(topic, { durable: true, autoDelete: false, exclusive: false });
				await channel.queueBind(topic, topic, "");
				await channel.confirmSelect();
				await channel.basicPublish(topic, "", data, {
					contentType: "application/json",
					deliveryMode: 2,
				});
			} finally {
				if (!channel.closed) await channel.close();
			}
		} catch {
			throw new Error("Could not publish RabbitMQ update");
		} finally {
			if (--publishing === 0) connection?.socket?.unref();
		}
	};
}
