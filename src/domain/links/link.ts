export interface Link {
	id: number;
	code: string;
	domain: string;
	long_url: string;
	created_at: string;
	tags: string;
	valid_since: string | null;
	valid_until: string | null;
	max_visits: number | null;
	title: string | null;
	crawlable: number;
	forward_query: number;
	total: number;
	bots: number;
	rules: string;
	api_key_name: string | null;
}
