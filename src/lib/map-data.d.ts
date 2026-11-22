// Type surface for src/lib/map-data.mjs (pattern: src/layouts/Layout.d.ts).

export interface MapPoint {
	lat: number;
	lng: number;
	top: number;
	left: number;
	slug: string | null;
	name: string;
	province: string;
	regions: string[];
	climate: string | null;
}

export interface MapRegionPin {
	name: string;
	count: number;
	climate: string | null;
	top: number;
	left: number;
}

export interface MapClimate {
	covered: number;
	total: number;
	buckets: { name: string; count: number }[];
}

export interface MapPayload {
	updated: string | null;
	recordCount: number;
	points: MapPoint[];
	regionPins: MapRegionPin[];
	climate: MapClimate;
}

export function slugify(name: unknown): string;
export function parseMapDataset(src: string): { updated: string | null; records: any[] };
export function normalizeProvince(raw: unknown): string;
export const NO_PROVINCE: string;
export function projectVn(lat: number, lng: number): { top: number; left: number };
export const REGION_PINS: Readonly<Record<string, { top: number; left: number }>>;
export function regionPin(region: string): { top: number; left: number } | null;
export function densityColor(count: number): string;
export function densityClass(count: number): string;
export function climateColor(climate: string | null): string;
export function regionColor(region: string): string;
export function aggregateByRegion(species: any[]): { name: string; count: number }[];
export function aggregateByProvince(points: any[]): { name: string; count: number }[];
export function aggregateByClimate(species: any[]): MapClimate;
export function buildMapData(datasetSrc: string, species: any[]): MapPayload;
