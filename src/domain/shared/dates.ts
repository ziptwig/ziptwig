export function iso(date = new Date()): string {
	return `${date.toISOString().slice(0, 19)}+00:00`;
}

export function responseDate(date: string, timeZone: string): string {
	return timeZone === "UTC" ? date : formatCalendarDate(new Date(date), timeZone);
}

const minuteMillis = 60_000;
const dayMillis = 86_400_000;
const months =
	"january february march april may june july august september october november december".split(" ");
const weekdays = "sunday monday tuesday wednesday thursday friday saturday".split(" ");
const ordinals =
	"first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth".split(" ");
const abbreviations = {
	z: 0,
	utc: 0,
	gmt: 0,
	wet: 0,
	west: 60,
	bst: 60,
	cet: 60,
	cest: 120,
	met: 60,
	mest: 120,
	eet: 120,
	eest: 180,
	msk: 180,
	est: -300,
	edt: -240,
	cst: -360,
	cdt: -300,
	mst: -420,
	mdt: -360,
	pst: -480,
	pdt: -420,
	ast: -240,
	adt: -180,
	nst: -210,
	ndt: -9052 / 60,
	akst: -540,
	akdt: -480,
	hst: -600,
	ist: 120,
	jst: 540,
	kst: 510,
	hkt: 480,
	aest: 600,
	aedt: 660,
	acst: 570,
	acdt: 630,
	awst: 480,
	nzst: 720,
	nzdt: 780,
	chst: 600,
	npt: -150,
	sast: 120,
	wat: 60,
	eat: 180,
	cat: 120,
	wib: 420,
	wita: 480,
	wit: 540,
};
const fixedOffsets = new Map(Object.entries(abbreviations));

function abbreviationOffset(token: string) {
	const known = fixedOffsets.get(token);
	if (known !== undefined || token.length !== 1) return known;
	// Military zone letters skip J. Z is already the UTC abbreviation.
	const east = "abcdefghiklm".indexOf(token);
	const west = "nopqrstuvwxy".indexOf(token);
	return east >= 0 ? (east + 1) * 60 : west >= 0 ? -(west + 1) * 60 : undefined;
}

function utc(year: number, month: number, day: number) {
	const date = new Date(0);
	date.setUTCFullYear(year, month - 1, day);
	return date;
}

function names(words: string[]) {
	return words.map((word) => `${word}|${word.slice(0, 3)}`).join("|");
}

const monthName = `(?:${names(months)}|sept)`;
const weekdayName = `(?:${names(weekdays)}|tues|weds|thur|thurs)`;
const dateEnd = "(?=$|[TtZz]|[\\s+-])";
const textDay = "(\\d{1,2})(?:st|nd|rd|th)?";
const textYear = "(\\d{4}|\\d{2})";
const dayMonth = new RegExp(`^${textDay}[\\s.-]+(${monthName})(?:[\\s.-]+${textYear})?${dateEnd}`, "i");
const monthDay = new RegExp(
	`^(${monthName})[\\s.-]+${textDay}(?:,?[\\s.-]+${textYear})?${dateEnd}`,
	"i",
);
const monthYear = new RegExp(`^(${monthName})[\\s.-]+(\\d{4})${dateEnd}`, "i");
const yearMonth = new RegExp(`^(\\d{4})[\\s.-]+(${monthName})${dateEnd}`, "i");
const yearMonthDay = new RegExp(
	`^(\\d{4})-(${months.map((month) => month.slice(0, 3)).join("|")})-([0-2]\\d|3[01])${dateEnd}`,
	"i",
);
const readWeekday = new RegExp(`^(${weekdayName})\\.?(?![a-z0-9_]),?`, "i");
const relative = new RegExp(
	`^([+-]?\\d{1,12}\\s*|(?:next|last|previous|this|${ordinals.join("|")})\\s+)` +
		`(weekdays?|weeks?|fortnights?|months?|years?|days?|hours?|minutes?|seconds?|milliseconds?|microseconds?|msecs?|usecs?|ms|(?:${weekdayName})s?\\.?)` +
		`(?![a-z0-9_])`,
	"i",
);
const clock =
	/^(?<iso>T)?(?<hour>\d{1,2})[.:](?<minute>\d{1,2})(?:[.:](?<second>\d{1,2})(?:\.(?<fraction>\d+))?)?(?<space>\s*)(?:(?<meridiem>[ap])\.?m\.?(?![a-z]))?(?![\d:.])/i;
const isoClock = /^T(?<hour>\d{2})(?:(?<minute>\d{2})(?<second>\d{2})?)?(?![\d:.])/i;
const compactClock = /^(?<hour>\d{2})(?<minute>\d{2})(?<second>\d{2})?(?![\d:.])/;
const meridiemClock = /^(?<hour>\d{1,2})\s*(?<meridiem>[ap])\.?m\.?(?![a-z])/i;
const shiftedOffset =
	/^(?:gmt)?([+-])(?:(\d{1,2}):(\d{2})(?::(\d{2}))?(?![\d:])|(\d{2})(\d{2})(\d{2})(?=\d{4}\b|\b)|(\d{1,4})(?![\d:]))/i;
const namedZone = /^(?:[a-z][a-z0-9_+-]*(?:\/[a-z0-9_+-]+)+|[a-z][a-z0-9_]*)/i;

// Match the more specific calendar and clock forms before interpreting
// a word as a zone or a signed number as a UTC offset.
const modifiers = [
	["boundary", /^(first|last)\s+day\s+of\b/i],
	["relative", relative],
	["weekday", readWeekday],
	["keyword", /^(now|today|tomorrow|yesterday|midnight|noon)\b/i],
	["ago", /^ago\b/i],
	["clock", clock],
	["clock", isoClock],
	["clock", compactClock],
	["clock", meridiemClock],
	["offset", shiftedOffset],
	["zone", namedZone],
] as const;

function readModifier(text: string) {
	for (const [kind, pattern] of modifiers) {
		const match = pattern.exec(text);
		if (match) return { kind, match };
	}
}

function shortIndex(words: string[], name: string) {
	return words.findIndex((word) => word.startsWith(name.slice(0, 3).toLowerCase()));
}

function fourDigitYear(value: string | undefined) {
	if (value === undefined) return undefined;
	const year = Number(value);
	return value.length === 4 ? year : year + (year < 70 ? 2000 : 1900);
}

interface CalendarToken {
	token: string;
	year: number | undefined;
	month: number;
	day: number;
	warning?: true;
}

const isoCalendar = new RegExp(
	`^(\\d{4})(?:-(\\d{1,2})(?:-(\\d{1,2}))?|\\/(\\d{1,2})\\/(\\d{1,2}))${dateEnd}`,
);
const basicCalendar = new RegExp(`^(\\d{4})(\\d{2})(\\d{2})${dateEnd}`);
const ordinalCalendar = new RegExp(`^(\\d{4})-?(\\d{3})${dateEnd}`);
const weekCalendar = new RegExp(`^(\\d{4})-?W(\\d{2})(?:-?([1-7]))?${dateEnd}`, "i");
function calendarToken(text: string): CalendarToken | null {
	const iso = basicCalendar.exec(text) ?? isoCalendar.exec(text);
	if (iso)
		return { token: iso[0], year: +iso[1], month: +(iso[2] ?? iso[4]), day: +(iso[3] ?? iso[5] ?? 1) };
	const ordinal = ordinalCalendar.exec(text);
	if (ordinal) {
		if (+ordinal[2] < 1 || +ordinal[2] > 366) return null;
		const date = utc(+ordinal[1], 1, +ordinal[2]);
		return {
			token: ordinal[0],
			year: date.getUTCFullYear(),
			month: date.getUTCMonth() + 1,
			day: date.getUTCDate(),
			// PHP builds the ordinal relative to January day zero, emitting a warning.
			warning: true,
		};
	}
	const week = weekCalendar.exec(text);
	if (week) {
		if (+week[2] < 1 || +week[2] > 53) return null;
		const date = utc(+week[1], 1, 4);
		date.setUTCDate(4 + (+week[2] - 1) * 7 + +(week[3] ?? 1) - (date.getUTCDay() || 7));
		return {
			token: week[0],
			year: date.getUTCFullYear(),
			month: date.getUTCMonth() + 1,
			day: date.getUTCDate(),
		};
	}
	const numeric = /^(\d{1,2})([./-])(\d{1,2})\2(\d{4}|\d{2})(?=$|[TtZz]|[\s+-])/.exec(text);
	if (numeric) {
		const [token, left, separator, right, year] = numeric;
		// In the short dotted form a valid clock takes precedence over a date.
		if (separator === "." && year.length === 2 && +left <= 24 && +right <= 59 && +year <= 60)
			return null;
		return {
			token,
			year: fourDigitYear(year),
			month: +(separator === "/" ? left : right),
			day: +(separator === "/" ? right : left),
		};
	}
	const monthAndYear = monthYear.exec(text);
	const yearFirst = yearMonthDay.exec(text);
	if (yearFirst) {
		return {
			token: yearFirst[0],
			year: +yearFirst[1],
			month: shortIndex(months, yearFirst[2]) + 1,
			day: +yearFirst[3],
		};
	}
	const yearAndMonth = yearMonth.exec(text);
	if (monthAndYear) {
		return {
			token: monthAndYear[0],
			year: +monthAndYear[2],
			month: shortIndex(months, monthAndYear[1]) + 1,
			day: 1,
		};
	}
	if (yearAndMonth) {
		return {
			token: yearAndMonth[0],
			year: +yearAndMonth[1],
			month: shortIndex(months, yearAndMonth[2]) + 1,
			day: 1,
		};
	}
	const dayFirst = dayMonth.exec(text);
	const monthFirst = monthDay.exec(text);
	const named = dayFirst ?? monthFirst;
	if (!named) return null;
	const [, first, second, year] = named;
	return {
		token: named[0],
		year: fourDigitYear(year),
		month: shortIndex(months, dayFirst ? second : first) + 1,
		day: +(dayFirst ? first : second),
	};
}

function createZoneFormatter(timeZone: string) {
	return new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" });
}

// Bound reuse of trusted deployment settings; never cache zones supplied in inputs.
let configuredFormatter: { name: string; zone: Intl.DateTimeFormat } | undefined;
function configuredZone(timeZone: string) {
	if (timeZone === "UTC") return undefined;
	if (configuredFormatter?.name !== timeZone)
		configuredFormatter = { name: timeZone, zone: createZoneFormatter(timeZone) };
	return configuredFormatter.zone;
}

function zoneFormatter(timeZone: string) {
	try {
		return createZoneFormatter(timeZone);
	} catch (error) {
		if (!(error instanceof RangeError)) throw error;
		return undefined;
	}
}

function offsetAt(zone: Intl.DateTimeFormat, instant: number) {
	const text = zone.formatToParts(instant).find((part) => part.type === "timeZoneName")?.value;
	if (text === "GMT") return 0;
	const match = /^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text ?? "");
	if (!match) return NaN;
	const [, sign, hour, minute, second = "0"] = match;
	return (sign === "-" ? -1 : 1) * ((+hour * 60 + +minute) * minuteMillis + +second * 1000);
}

function daylightAtFold(zone: Intl.DateTimeFormat, instant: number, after: number, before: number) {
	const timeZone = zone.resolvedOptions().timeZone;
	const year = new Date(instant + after).getUTCFullYear();
	const hour = 60 * minuteMillis;
	// ICU display names do not expose negative DST, or flags for some historical offsets.
	if (timeZone === "Europe/Dublin" && year >= 1971) return true;
	if (timeZone === "Africa/Casablanca" || timeZone === "Africa/El_Aaiun")
		return year >= 2019 && offsetAt(zone, instant + 60 * dayMillis) === before;
	if (timeZone === "Africa/Windhoek" && year >= 1994 && year <= 2017) return true;
	if (timeZone === "Europe/Prague" && year === 1946 && after === 0) return true;
	if (timeZone === "Europe/Lisbon" && year >= 1942 && year <= 1945 && after === hour) return true; // Return from double summer time.
	if ((timeZone === "Europe/Kyiv" || timeZone === "Europe/Kiev") && year === 1941 && after === 2 * hour)
		return true; // The change moved from Moscow standard time into Central European summer time.
	if (timeZone === "Europe/Moscow" && year < 1922 && after > 3 * hour) return true;
	const label = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "long" })
		.formatToParts(instant)
		.find((part) => part.type === "timeZoneName")?.value;
	return /(?:Daylight|Summer) Time$/.test(label ?? "");
}

function zonedInstant(zone: Intl.DateTimeFormat, wall: number, foldOffset?: number | "implicit") {
	if (!Number.isFinite(wall) || Math.abs(wall) > 8.64e15 - 2 * dayMillis) return NaN;
	const before = offsetAt(zone, wall - dayMillis);
	const after = offsetAt(zone, wall + dayMillis);
	const earlier = wall - before;
	if (before === after) return earlier;
	const later = wall - after;
	const earlierMatches = offsetAt(zone, earlier) === before;
	const laterMatches = offsetAt(zone, later) === after;
	if (earlierMatches && laterMatches) {
		// With no explicit zone PHP starts at the offset at the unadjusted wall
		// coordinate; calendar-day addition instead carries its original offset.
		const preferred = typeof foldOffset === "number" ? foldOffset : offsetAt(zone, wall);
		if (preferred === before) return earlier;
		if (foldOffset !== undefined || preferred < 0) return later;
		// An explicit zone can recover the earlier occurrence by looking back two
		// hours from the later candidate, unless that candidate is already daylight.
		// This matters when a political change repeats more than two clock hours.
		if (
			offsetAt(zone, later - 120 * minuteMillis) !== before ||
			daylightAtFold(zone, later, after, before)
		) {
			return later;
		}
		return earlier;
	}
	return earlierMatches || !laterMatches ? earlier : later;
}

/** Serialize an instant as PHP's ATOM format in the configured calendar. */
export function formatCalendarDate(date: Date, timeZone: string): string {
	const zone = configuredZone(timeZone);
	const time = date.getTime();
	const offset = zone ? offsetAt(zone, time) : 0;
	const local = offset === 0 ? date : new Date(time + offset);
	const minutes = Math.trunc(Math.abs(offset) / minuteMillis);
	const hours = String(Math.trunc(minutes / 60)).padStart(2, "0");
	const remainder = String(minutes % 60).padStart(2, "0");
	// PHP uses a minimum of four year digits, not ISO's signed six-digit form.
	const wall = local
		.toISOString()
		.slice(0, -5)
		.replace(
			/^([+-])(\d{6})/,
			(_, sign: string, year: string) =>
				`${sign === "-" ? "-" : ""}${String(Number(year)).padStart(4, "0")}`,
		);
	return `${wall}${offset < 0 ? "-" : "+"}${hours}:${remainder}`;
}

export function addCalendarDay(date: Date, timeZone: string): Date {
	const time = date.getTime();
	const zone = configuredZone(timeZone);
	if (!zone) return new Date(time + dayMillis);
	const offset = offsetAt(zone, time);
	return new Date(zonedInstant(zone, time + offset + dayMillis, offset));
}

function businessDayDelta(day: number, amount: number) {
	const weeks = Math.trunc(amount / 5);
	const rest = amount % 5;
	if (amount > 0) {
		const skip =
			rest === 0 ? (day === 0 ? -2 : day === 6 ? -1 : 0) : day === 6 ? 1 : day + rest > 5 ? 2 : 0;
		return weeks * 7 + rest + skip;
	}
	const skip =
		rest === 0 ? (day === 6 ? 2 : day === 0 ? 1 : 0) : day === 0 ? -1 : day + rest < 1 ? -2 : 0;
	return weeks * 7 + rest + skip;
}

/** Parse Chronos input in the configured calendar unless it specifies a timezone. */
export function parseLinkDate(input: string | number, timeZone: string, rejectWarnings = false): Date {
	if (typeof input === "number") {
		if (!Number.isInteger(input)) return new Date(NaN);
		if (input >= 0) return new Date(input * 1000);
		input = String(input);
	}
	const invalid = () => new Date(NaN);
	// Bound lexer work and timezone lookups on untrusted request fields.
	if (input.length > 512 || /[^\t\n\v\f\r -~]/.test(input)) return invalid();
	const value = input.trim();
	if (!value) return rejectWarnings ? invalid() : new Date();
	if (/^now$/i.test(value)) return new Date();
	if (/^\d+$/.test(input)) return new Date(Number(input) * 1000);
	if (/^@[+-]?\d+(?:\.\d+)?$/.test(value)) return new Date(Number(value.slice(1)) * 1000);
	let calendar: CalendarToken | null = null;
	let clockMicros: number | undefined;
	let seenTime = false;
	let zone: Intl.DateTimeFormat | undefined;
	let fixedOffset: number | undefined;
	let years = 0;
	let monthDelta = 0;
	let relativeMicros = 0;
	let days = 0;
	let elapsed = 0;
	let businessDays: number | undefined;
	let weekday: { day: number; strict: boolean; month: number } | undefined;
	let weekStart = false;
	let monthBoundary = 0;
	let canNegate = false;
	let warning = false;
	let text = value;
	while (text) {
		// In asctime the year follows the clock, not the month and day.
		if (calendar && calendar.year === undefined && seenTime && /^\d{4}\b/.test(text)) {
			calendar.year = Number(text.slice(0, 4));
			text = text.slice(4).trimStart();
			continue;
		}
		const date = calendarToken(text);
		if (date) {
			if (calendar || date.month > 12 || date.day > 31) return invalid();
			warning ||= date.warning === true;
			calendar = date;
			text = text.slice(date.token.length).trimStart();
			continue;
		}
		const modifierToken = readModifier(text);
		if (!modifierToken) return invalid();
		const { kind, match } = modifierToken;
		let token = match[0];
		if (kind === "boundary") {
			monthBoundary = match[1].toLowerCase() === "first" ? 1 : -1;
		} else if (kind === "relative") {
			const modifier = match[1].trimEnd().toLowerCase();
			const rawUnit = match[2].toLowerCase().replace(/\.$/, "");
			const unit = rawUnit === "ms" ? "msec" : rawUnit.replace(/s$/, "");
			const numeric = /^[+-]?\d/.test(modifier);
			const amount = numeric
				? +modifier
				: modifier === "next"
					? 1
					: modifier === "last" || modifier === "previous"
						? -1
						: modifier === "this"
							? 0
							: ordinals.indexOf(modifier) + 1;
			let day = -1;
			switch (unit) {
				case "year":
					years += amount;
					break;
				case "month":
					monthDelta += amount;
					break;
				case "fortnight":
					days += amount * 14;
					break;
				case "week":
					days += amount * 7;
					weekStart ||= !numeric && Math.abs(amount) <= 1;
					break;
				case "day":
					days += amount;
					break;
				case "hour":
					elapsed += amount * 60 * minuteMillis;
					break;
				case "minute":
					elapsed += amount * minuteMillis;
					break;
				case "millisecond":
				case "msec":
					elapsed += amount;
					break;
				case "microsecond":
				case "usec":
					relativeMicros += amount;
					break;
				case "second":
					elapsed += amount * 1000;
					break;
				case "weekday":
					businessDays = (businessDays ?? 0) + amount;
					break;
				default: {
					day = shortIndex(weekdays, unit);
					const ofMonth =
						modifier === "last" || ordinals.includes(modifier)
							? /^\s+of\b/i.exec(text.slice(token.length))
							: null;
					if (ofMonth) token += ofMonth[0];
					days += (amount > 0 ? amount - 1 : amount) * 7;
					weekday = {
						day,
						strict: !ofMonth && !numeric && modifier !== "this",
						month: ofMonth ? Math.sign(amount) : 0,
					};
					break;
				}
			}
			if (!numeric && (day >= 0 || unit === "weekday")) {
				clockMicros = 0;
				seenTime = false;
			}
			canNegate = true;
		} else if (kind === "weekday") {
			weekday = { day: shortIndex(weekdays, match[1]), strict: false, month: 0 };
			clockMicros = 0;
			seenTime = false;
			canNegate = true;
		} else if (kind === "keyword") {
			const word = token.toLowerCase();
			if (word !== "now") {
				clockMicros = word === "noon" ? 12 * 60 * minuteMillis * 1000 : 0;
				seenTime = word === "noon";
				if (word === "tomorrow" || word === "yesterday") {
					days += word === "tomorrow" ? 1 : -1;
					canNegate = true;
				}
			}
		} else if (kind === "ago") {
			if (!canNegate) return invalid();
			years = -years;
			relativeMicros = -relativeMicros;
			monthDelta = -monthDelta;
			days = -days;
			elapsed = -elapsed;
			if (businessDays !== undefined) businessDays = -businessDays;
			if (weekday) weekday.day = -weekday.day;
		} else if (kind === "clock") {
			if (
				seenTime ||
				(match.groups?.iso && match.groups.meridiem) ||
				(!calendar && /^\d{4}-\d/.test(text))
			) {
				return invalid();
			}
			const meridiem = match.groups?.meridiem?.toLowerCase();
			let hour = Number(match.groups?.hour);
			const minuteToken = match.groups?.minute ?? "00";
			const secondToken = match.groups?.second ?? "00";
			const minute = Number(minuteToken);
			const second = Number(secondToken);
			const fraction = match.groups?.fraction;
			if (meridiem) {
				if (
					hour < 1 ||
					hour > 12 ||
					minuteToken.length < 2 ||
					secondToken.length < 2 ||
					(fraction && match.groups?.space)
				)
					return invalid();
				hour = (hour % 12) + (meridiem === "p" ? 12 : 0);
			}
			if (hour > 24 || minute > 59 || second > 60) return invalid();
			warning ||= hour === 24 || second === 60;
			clockMicros =
				((hour * 60 + minute) * minuteMillis + second * 1000) * 1000 +
				(fraction ? +fraction.slice(0, 6).padEnd(6, "0") : 0);
			seenTime = true;
		} else {
			if (zone !== undefined || fixedOffset !== undefined) return invalid();
			if (kind === "offset") {
				const [, sign, hours, minutes, seconds, hh, mm, ss, digits = ""] = match;
				const hour = +(hours ?? hh ?? (digits.length > 2 ? digits.slice(0, -2) : digits));
				const minute = +(minutes ?? mm ?? (digits.length > 2 ? digits.slice(-2) : 0));
				const second = Number(seconds ?? ss ?? 0);
				if (hour > 24 || minute > 59 || second > 59) return invalid();
				fixedOffset = (sign === "-" ? -1 : 1) * ((hour * 60 + minute) * minuteMillis + second * 1000);
			} else {
				const offset = abbreviationOffset(token.toLowerCase());
				if (offset !== undefined) fixedOffset = offset * minuteMillis;
				else {
					zone = zoneFormatter(token);
					if (!zone) return invalid();
				}
			}
		}
		text = text.slice(token.length).trimStart();
	}

	const now = calendar?.year === undefined ? Date.now() : undefined;
	const defaultZone = zone ? undefined : configuredZone(timeZone);
	// A bare signed offset qualifies today's wall time in the default calendar.
	const nowZone = zone ?? defaultZone;
	const localNow =
		now === undefined ? undefined : new Date(now + (nowZone ? offsetAt(nowZone, now) : 0));
	const year = calendar?.year ?? localNow?.getUTCFullYear() ?? NaN;
	const monthIndex = calendar ? calendar.month - 1 : (localNow?.getUTCMonth() ?? NaN);
	const day = calendar?.day ?? localNow?.getUTCDate() ?? NaN;
	if (
		rejectWarnings &&
		(warning ||
			(calendar && (monthIndex < 0 || day < 1 || day > utc(year, monthIndex + 2, 0).getUTCDate())))
	) {
		return invalid();
	}
	const base = utc(year, monthIndex + 1, monthBoundary === 0 ? day : 1);
	if (monthBoundary < 0) base.setUTCMonth(monthIndex + 1, 0);
	if (weekday?.month) {
		base.setUTCMonth(base.getUTCMonth() + monthDelta + (weekday.month < 0 ? 1 : 0), 1);
		monthDelta = 0;
	}
	if (weekStart) {
		days += (((weekday?.day ?? 1) + 6) % 7) - ((base.getUTCDay() + 6) % 7);
	} else if (weekday) {
		const dow = base.getUTCDay();
		const difference = weekday.day - dow;
		// Move to the weekday before applying the accumulated calendar delta.
		if (weekday.day < 0) days += -weekday.day - dow - 7;
		else
			days += difference + ((days < 0 ? difference < 0 : difference < Number(weekday.strict)) ? 7 : 0);
	}
	const targetMonth = base.getUTCMonth() + monthDelta;
	const targetDay = monthBoundary > 0 ? 1 : monthBoundary < 0 ? 0 : base.getUTCDate() + days;
	base.setUTCFullYear(
		base.getUTCFullYear() + years,
		targetMonth + (monthBoundary < 0 ? 1 : 0),
		targetDay,
	);
	const time =
		clockMicros ??
		(calendar ? 0 : ((((localNow?.getTime() ?? 0) % dayMillis) + dayMillis) % dayMillis) * 1000);
	let wall = base.getTime() + elapsed + Math.floor((time + relativeMicros) / 1000);
	if (businessDays !== undefined)
		wall += businessDayDelta(new Date(wall).getUTCDay(), businessDays) * dayMillis;
	if (fixedOffset !== undefined) return new Date(wall - fixedOffset);
	const targetZone = zone ?? defaultZone;
	return new Date(targetZone ? zonedInstant(targetZone, wall, zone ? undefined : "implicit") : wall);
}
