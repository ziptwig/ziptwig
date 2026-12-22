import { expect, it } from "bun:test";
import { AMQPClient } from "@cloudamqp/amqp-client";
import { rabbitPublisher } from "../../../src/infrastructure/bun/rabbit";

it("does not enable RabbitMQ from credentials alone or an explicit false flag", () => {
	const env = { RABBITMQ_HOST: "rabbit.test", RABBITMQ_USER: "user", RABBITMQ_PASSWORD: "pass" };
	expect(rabbitPublisher(env)).toBeUndefined();
	expect(rabbitPublisher({ ...env, RABBITMQ_ENABLED: "false" })).toBeUndefined();
});

const brokerPort = process.env.ZIPTWIG_TEST_RABBIT_PORT;
it.skipIf(!brokerPort)("delivers persistent JSON through Shlink's topology", async () => {
	const host = "127.0.0.1";
	const user = "zip-test";
	const password = "rabbit:/@% test";
	const vhost = "/ziptwig/a";
	const publish = rabbitPublisher({
		RABBITMQ_ENABLED: "true",
		RABBITMQ_HOST: host,
		RABBITMQ_PORT: brokerPort,
		RABBITMQ_USER: user,
		RABBITMQ_PASSWORD: password,
		RABBITMQ_VHOST: vhost,
	});
	if (!publish) throw new Error("RabbitMQ publisher is disabled");
	const updates = ['{"visit":{"referer":"https://example.test/ż"}}', '{"visit":{"referer":""}}'];
	const topic = `https://shlink.io/new-visit/${crypto.randomUUID()}`;
	const broker = await new AMQPClient(
		`amqp://${user}:${encodeURIComponent(password)}@${host}:${brokerPort}/${encodeURIComponent(vhost)}`,
	).connect();
	try {
		await Promise.all(updates.map((data) => publish(topic, data)));
		const channel = await broker.channel();
		try {
			await channel.exchangeDeclare(topic, "direct", { durable: true, autoDelete: false });
			await channel.queueDeclare(topic, { durable: true, autoDelete: false, exclusive: false });
			const received = [];
			for (const _ of updates) {
				const message = await channel.basicGet(topic, { noAck: true });
				expect(message).toMatchObject({
					exchange: topic,
					routingKey: "",
					properties: { contentType: "application/json", deliveryMode: 2 },
				});
				received.push(message?.bodyToString());
			}
			expect(received.sort()).toEqual(updates.sort());
		} finally {
			const cleanup = await broker.channel();
			await cleanup.queueDelete(topic);
			await cleanup.exchangeDelete(topic);
		}
	} finally {
		await broker.close();
	}
});
