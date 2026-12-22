declare module "*.sql" {
	const migration: string;
	export default migration;
}

declare module "*/dist/worker.js" {
	const worker: typeof import("./src/worker").default;
	export default worker;
}
