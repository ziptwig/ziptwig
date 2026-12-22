export interface Window {
	currentPage: number;
	size: number | null;
	offset: number;
}

export function pagination(window: Window, totalItems: number, itemsInCurrentPage: number) {
	const itemsPerPage = window.size ?? Math.max(totalItems, 1);
	const pagesCount = Math.max(1, Math.ceil(totalItems / itemsPerPage));
	if (window.currentPage > pagesCount) return null;
	return { currentPage: window.currentPage, pagesCount, itemsPerPage, itemsInCurrentPage, totalItems };
}
