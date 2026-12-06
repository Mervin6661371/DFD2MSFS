const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const DEFAULT_SOURCE = path.resolve("source/db.s3db");
const DEFAULT_OUTPUT = path.resolve("build/dfdv2-msfs");
const PACKAGE_NAME = "dfdv2-msfs2024";
const PACKAGE_TITLE = "DFDv2 Navigation Data for MSFS 2024";

function usage() {
  console.log(
    [
      "Usage:",
      "  node tools/dfdv2-to-msfs.js <db.s3db> <output-dir> [--airports ZBAA,ZSPD] [--exclude-airports ZBAA]",
      "",
      "Options:",
      "  --airports <ids>  Generate only these airports and local navaids/waypoints.",
      "  --exclude-airports <ids>  Omit airport facility/procedure records for these IDs.",
      "  --skip-enroute    Omit global VOR/NDB/waypoint/airway records.",
      "  --skip-airports   Omit airport/runway/procedure records.",
    ].join("\n"),
  );
}

function parseArgs(argv) {
  const source = path.resolve(argv[2] || DEFAULT_SOURCE);
  const output = path.resolve(argv[3] || DEFAULT_OUTPUT);
  const options = {
    source,
    output,
    airportFilter: null,
    airportExclusions: new Set(),
    skipEnroute: false,
    skipAirports: false,
  };
  for (let index = 4; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--airports") {
      index += 1;
      options.airportFilter = new Set(
        String(argv[index] || "")
          .split(",")
          .map((value) => value.trim().toUpperCase())
          .filter(Boolean),
      );
    } else if (arg === "--exclude-airports") {
      index += 1;
      for (const value of String(argv[index] || "").split(",")) {
        const identifier = value.trim().toUpperCase();
        if (identifier) options.airportExclusions.add(identifier);
      }
    } else if (arg === "--skip-enroute") {
      options.skipEnroute = true;
    } else if (arg === "--skip-airports") {
      options.skipAirports = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

function escapeXml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function clean(value) {
  return String(value ?? "").trim();
}

function sanitizeIdent(value) {
  return clean(value)
    .replace(/\s+/g, "")
    .replace(/\([^)]*\)$/, "")
    .slice(0, 8);
}

function sanitizeProcedureName(value) {
  return clean(value)
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, 6);
}

function asNumber(value) {
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

function fixed(value, digits = 8) {
  const number = asNumber(value);
  return number === null ? null : number.toFixed(digits);
}

function feet(value, digits = 1) {
  const number = asNumber(value);
  if (number === null) return null;
  return `${Number(number.toFixed(digits))}F`;
}

function nauticalMiles(value, digits = 2) {
  const number = asNumber(value);
  if (number === null || Math.abs(number) < 0.005) return null;
  return `${Number(number.toFixed(digits))}N`;
}

function angle(value, digits = 2) {
  const number = asNumber(value);
  if (number === null) return null;
  return Number(number.toFixed(digits)).toString();
}

function attributes(values) {
  return Object.entries(values)
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([name, value]) => ` ${name}="${escapeXml(value)}"`)
    .join("");
}

function qmidFromCoordinates(latitude, longitude) {
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }
  const level4Column = Math.floor((longitude + 180) / 30);
  const level4Row = Math.floor((90 - latitude) / 22.5);
  const level7Column = Math.floor((longitude + 180) / 3.75);
  const level7Row = Math.floor((90 - latitude) / 2.8125);
  return {
    directory: `${String(level4Column).padStart(2, "0")}${String(level4Row).padStart(2, "0")}`,
    grid: `${String(level7Column).padStart(2, "0")}${String(level7Row).padStart(2, "0")}`,
  };
}

function isPresent(value) {
  return value !== null && value !== undefined && clean(value) !== "";
}

function xmlHeader(cycle) {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    `<FSData version="9.0" source="DFDv2 ${escapeXml(cycle.cycle)}">`,
  ];
}

function xmlFooter() {
  return "</FSData>";
}

function sourcePath(output, prefix, qmid, filename) {
  return path.join(output, "PackageSources", "navdata", filename);
}

function mkdirFor(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
}

function parseCycle(header) {
  const cycle = clean(header?.cycle) || "0000";
  const rawValidity = clean(header?.effective_fromto);
  let effectiveFrom = null;
  let effectiveTo = null;
  if (/^\d{10}$/.test(rawValidity)) {
    const begin = rawValidity.slice(0, 6);
    const end = rawValidity.slice(6, 10);
    effectiveFrom = `20${begin.slice(0, 2)}-${begin.slice(2, 4)}-${begin.slice(4, 6)}`;
    effectiveTo = `20${begin.slice(0, 2)}-${end.slice(0, 2)}-${end.slice(2, 4)}`;
  }
  return {
    cycle,
    cycleNumber: cycle.slice(-2),
    effectiveFrom,
    effectiveTo,
    provider: clean(header?.data_provider),
    datasetVersion: clean(header?.dataset_version),
    revision: clean(header?.revision),
  };
}

function formatCycleDate(value) {
  return value ? value.replaceAll("-", "") : "00000000";
}

function parseRunwayIdentifier(value) {
  const code = clean(value).replace(/^RW/, "");
  const match = code.match(/^(\d{1,2})([LRCWAB]?)$/i);
  if (!match) return null;
  const runwayNumber = match[1].padStart(2, "0");
  if (Number(runwayNumber) > 36) return null;
  const designator = match[2] ? match[2].toUpperCase() : "NONE";
  return { code, runwayNumber, designator };
}

function angularDifference(a, b) {
  let difference = Math.abs(a - b) % 360;
  if (difference > 180) difference = 360 - difference;
  return difference;
}

function haversineNauticalMiles(lat1, lon1, lat2, lon2) {
  const radians = Math.PI / 180;
  const dLat = (lat2 - lat1) * radians;
  const dLon = (lon2 - lon1) * radians;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * radians) *
      Math.cos(lat2 * radians) *
      Math.sin(dLon / 2) ** 2;
  return 3440.065 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function mapSurface(code) {
  const value = clean(code).toUpperCase();
  const mapping = {
    ASP: "ASPHALT",
    ASPH: "ASPHALT",
    ASPHALT: "ASPHALT",
    CON: "CONCRETE",
    CONC: "CONCRETE",
    CONCRETE: "CONCRETE",
    GRE: "GRASS",
    GRASS: "GRASS",
    GRAVEL: "GRAVEL",
    GV: "GRAVEL",
    SAND: "SAND",
    WATER: "WATER",
    WAT: "WATER",
    SNOW: "SNOW",
    ICE: "ICE",
  };
  return mapping[value] || "UNKNOWN";
}

function pairRunways(rows) {
  const candidates = rows
    .map((row) => ({
      ...row,
      parsed: parseRunwayIdentifier(row.runway_identifier),
      latitude: asNumber(row.runway_latitude),
      longitude: asNumber(row.runway_longitude),
      bearing: asNumber(row.runway_true_bearing),
      length: asNumber(row.runway_length),
      width: asNumber(row.runway_width),
    }))
    .filter(
      (row) =>
        row.parsed &&
        row.latitude !== null &&
        row.longitude !== null &&
        row.bearing !== null,
    )
    .sort((a, b) => a.parsed.code.localeCompare(b.parsed.code));
  const used = new Set();
  const result = [];

  for (let firstIndex = 0; firstIndex < candidates.length; firstIndex += 1) {
    if (used.has(firstIndex)) continue;
    const first = candidates[firstIndex];
    let matchIndex = -1;
    let bestScore = Number.POSITIVE_INFINITY;
    const reciprocalNumber = ((Number(first.parsed.runwayNumber) + 17) % 36) + 1;
    const reciprocalNumberText = String(reciprocalNumber).padStart(2, "0");
    const reciprocalDesignator =
      first.parsed.designator === "L"
        ? "R"
        : first.parsed.designator === "R"
          ? "L"
          : first.parsed.designator;

    for (let secondIndex = firstIndex + 1; secondIndex < candidates.length; secondIndex += 1) {
      if (used.has(secondIndex)) continue;
      const second = candidates[secondIndex];
      if (
        second.parsed.runwayNumber === reciprocalNumberText &&
        second.parsed.designator === reciprocalDesignator
      ) {
        matchIndex = secondIndex;
        break;
      }
    }

    if (matchIndex < 0) for (let secondIndex = firstIndex + 1; secondIndex < candidates.length; secondIndex += 1) {
      if (used.has(secondIndex)) continue;
      const second = candidates[secondIndex];
      const lengthDelta = Math.abs((first.length || 0) - (second.length || 0));
      const widthDelta = Math.abs((first.width || 0) - (second.width || 0));
      const headingDelta = angularDifference(first.bearing, second.bearing);
      const endpointDistance = haversineNauticalMiles(
        first.latitude,
        first.longitude,
        second.latitude,
        second.longitude,
      );
      if (
        Math.abs(headingDelta - 180) <= 10
      ) {
        const score =
          lengthDelta * 0.01 +
          widthDelta * 0.1 +
          Math.abs(headingDelta - 180) * 100 +
          endpointDistance;
        if (score < bestScore) {
          bestScore = score;
          matchIndex = secondIndex;
        }
      }
    }

    used.add(firstIndex);
    if (matchIndex >= 0) used.add(matchIndex);
    result.push({
      primary: first,
      secondary: matchIndex >= 0 ? candidates[matchIndex] : null,
    });
  }
  const seenRunways = new Set();
  return result.filter((pair) => {
    const key = `${pair.primary.parsed.runwayNumber}${pair.primary.parsed.designator}`;
    if (seenRunways.has(key)) return false;
    seenRunways.add(key);
    return true;
  });
}

function writeRunway(pair) {
  const primary = pair.primary;
  const secondary = pair.secondary;
  const patternAltitude = feet(primary.traffic_pattern_altitude);
  return `      <Runway${attributes({
    lat: fixed(primary.latitude),
    lon: fixed(primary.longitude),
    alt: feet(primary.landing_threshold_elevation),
    surface: mapSurface(primary.surface_code),
    heading: angle(primary.bearing),
    length: feet(primary.length, 0),
    width: feet(primary.width, 0),
    number: primary.parsed.runwayNumber,
    designator: primary.parsed.designator,
    primaryDesignator: primary.parsed.designator,
    secondaryDesignator: secondary
      ? secondary.parsed.designator
      : primary.parsed.designator,
    patternAltitude,
    primaryTakeoff: "TRUE",
    primaryLanding: "TRUE",
    secondaryTakeoff: "TRUE",
    secondaryLanding: "TRUE",
    primaryPattern: clean(primary.traffic_pattern) === "R" ? "RIGHT" : "LEFT",
    secondaryPattern:
      secondary && clean(secondary.traffic_pattern) === "R" ? "RIGHT" : "LEFT",
  })}/>`;
}

function mapNavaidType(navaidClass) {
  const code = clean(navaidClass).replaceAll(" ", "");
  if (code.includes("H")) return "HIGH";
  if (code.includes("L")) return "LOW";
  return "TERMINAL";
}

function mapNdbType(navaidClass) {
  const code = clean(navaidClass).replaceAll(" ", "");
  if (code.startsWith("HH")) return "HH";
  if (code.startsWith("MH")) return "MH";
  if (code.includes("COMPASS")) return "COMPASS_POINT";
  return "H";
}

function writeVor(row) {
  const navaidClass = clean(row.navaid_class);
  const first = navaidClass[0] || "V";
  const dme = navaidClass[1] === "D";
  const tacan = first === "T";
  const dmeOnly = !tacan && !navaidClass.startsWith("V");
  const children = [];
  if (isPresent(row.dme_latitude) && isPresent(row.dme_longitude)) {
    children.push(
      `    <Dme${attributes({
        lat: fixed(row.dme_latitude),
        lon: fixed(row.dme_longitude),
        alt: feet(row.dme_elevation),
        range: nauticalMiles(row.range, 0),
      })}/>`,
    );
  }
  return [
    `  <Vor${attributes({
      lat: fixed(row.navaid_latitude),
      lon: fixed(row.navaid_longitude),
      alt: "0F",
      type: mapNavaidType(navaidClass),
      frequency: fixed(row.navaid_frequency, 3),
      magvar: angle(row.magnetic_variation),
      range: nauticalMiles(row.range, 0),
      region: clean(row.icao_code),
      ident: sanitizeIdent(row.navaid_identifier),
      name: clean(row.navaid_name),
      nav: dmeOnly ? "FALSE" : "TRUE",
      dmeOnly: dmeOnly ? "TRUE" : "FALSE",
      dme: dme || dmeOnly ? "TRUE" : "FALSE",
      tacan: tacan ? "TRUE" : null,
    })}>`,
    ...children,
    "  </Vor>",
  ].join("\n");
}

function writeNdb(row) {
  return `  <Ndb${attributes({
    lat: fixed(row.navaid_latitude),
    lon: fixed(row.navaid_longitude),
    alt: "0F",
    type: mapNdbType(row.navaid_class),
    frequency: fixed(row.navaid_frequency, 2),
    range: nauticalMiles(row.range, 0),
    magvar: angle(row.magnetic_variation),
    region: clean(row.icao_code),
    ident: sanitizeIdent(row.navaid_identifier),
    name: clean(row.navaid_name),
  })}/>`;
}

function writeWaypoint(row, routes, indent = "  ") {
  const lines = [
    `${indent}<Waypoint${attributes({
      lat: fixed(row.latitude),
      lon: fixed(row.longitude),
      waypointType: "NAMED",
      waypointRegion: clean(row.icao_code),
      waypointIdent: sanitizeIdent(row.waypoint_identifier),
      magvar: angle(row.magnetic_variation),
    })}>`,
  ];
  for (const route of routes) {
    lines.push(
      `${indent}  <Route${attributes({
        name: route.name,
        routeType: route.routeType,
      })}>`,
    );
    if (route.previous) {
      lines.push(
        `${indent}    <Previous${attributes({
          waypointRegion: route.previous.region,
          waypointIdent: route.previous.ident,
          waypointType: "NAMED",
          altitudeMinimum: feet(route.previous.minimumAltitude),
        })}/>`,
      );
    }
    if (route.next) {
      lines.push(
        `${indent}    <Next${attributes({
          waypointRegion: route.next.region,
          waypointIdent: route.next.ident,
          waypointType: "NAMED",
          altitudeMinimum: feet(route.next.minimumAltitude),
        })}/>`,
      );
    }
    lines.push(`${indent}  </Route>`);
  }
  lines.push(`${indent}</Waypoint>`);
  return lines.join("\n");
}

function fixTypeFromRefTable(refTable, ident) {
  const code = clean(refTable).toUpperCase();
  if (code === "D" || code === "V" || code === "P") return "VOR";
  if (code === "N") return "NDB";
  if (code === "I" || code === "PI") return "LOCALIZER";
  if (code === "PG" || /^RW/i.test(clean(ident))) return "RUNWAY";
  if (code === "PN") return "TERMINAL_NDB";
  if (code === "PC") return "TERMINAL_WAYPOINT";
  if (code === "EA") return "WAYPOINT";
  if (code === "A") return "AIRPORT";
  return "TERMINAL_WAYPOINT";
}

function navigationFixType(refTable, ident) {
  const type = fixTypeFromRefTable(refTable, ident);
  return type === "RUNWAY" ? "TERMINAL_WAYPOINT" : type;
}

function bearingBetween(first, second) {
  if (!first || !second) return null;
  const toRadians = Math.PI / 180;
  const lat1 = first[0] * toRadians;
  const lat2 = second[0] * toRadians;
  const deltaLongitude = (second[1] - first[1]) * toRadians;
  const y = Math.sin(deltaLongitude) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLongitude);
  return (Math.atan2(y, x) / toRadians + 360) % 360;
}

const LEG_ALLOWED = {
  IF: new Set(["fix", "alt", "speed"]),
  TF: new Set(["fix", "course", "distance", "alt", "speed"]),
  CF: new Set([
    "fix",
    "course",
    "distance",
    "theta",
    "rho",
    "timeDistance",
    "alt",
    "speed",
  ]),
  DF: new Set(["fix", "alt", "speed"]),
  FA: new Set([
    "fix",
    "course",
    "distance",
    "recommended",
    "theta",
    "rho",
    "timeDistance",
    "alt",
    "speed",
  ]),
  FC: new Set([
    "fix",
    "course",
    "recommended",
    "theta",
    "rho",
    "timeDistance",
    "alt",
    "speed",
  ]),
  FD: new Set(["recommended", "theta", "rho", "alt", "speed"]),
  FM: new Set(["fix", "course", "recommended", "timeDistance", "alt", "speed"]),
  CA: new Set(["course", "alt", "speed"]),
  VA: new Set(["course", "alt", "speed"]),
  VM: new Set(["course", "speed"]),
  VI: new Set(["course", "speed"]),
  CD: new Set([
    "fix",
    "course",
    "distance",
    "recommended",
    "theta",
    "rho",
    "timeDistance",
    "speed",
  ]),
  CI: new Set(["course", "recommended", "theta", "rho", "timeDistance", "speed"]),
  CR: new Set(["course", "distance", "speed"]),
  AF: new Set(["fix", "course", "distance", "alt", "speed"]),
  RF: new Set([
    "fix",
    "course",
    "center",
    "radius",
    "turn",
    "distance",
    "recommended",
    "theta",
    "alt",
    "speed",
  ]),
  PI: new Set([
    "fix",
    "course",
    "recommended",
    "theta",
    "rho",
    "timeDistance",
    "turn",
    "alt",
    "speed",
  ]),
  HA: new Set(["fix", "course", "turn", "timeDistance", "theta", "rho", "alt"]),
  HF: new Set(["fix", "course", "turn", "timeDistance", "theta", "rho", "alt"]),
  HM: new Set(["fix", "course", "turn", "timeDistance", "theta", "rho", "alt"]),
};

const LEG_REQUIRED = {
  IF: new Set(["fix"]),
  TF: new Set(["fix", "course"]),
  CF: new Set(["fix", "course", "theta", "rho", "timeDistance"]),
  DF: new Set(["fix"]),
  FA: new Set([
    "fix",
    "course",
    "recommended",
    "theta",
    "rho",
    "timeDistance",
  ]),
  FC: new Set([
    "fix",
    "course",
    "recommended",
    "theta",
    "rho",
    "timeDistance",
  ]),
  FD: new Set(["recommended", "theta", "rho"]),
  FM: new Set(["fix", "timeDistance"]),
  CA: new Set(["course", "alt"]),
  VA: new Set(["course", "alt"]),
  VM: new Set(["course"]),
  VI: new Set(["course"]),
  CD: new Set([
    "fix",
    "course",
    "distance",
    "recommended",
    "theta",
    "rho",
    "timeDistance",
  ]),
  CI: new Set(["course", "recommended", "theta", "rho"]),
  CR: new Set(["course", "distance"]),
  AF: new Set(["fix", "course", "distance"]),
  RF: new Set(["fix", "course", "center", "radius", "theta"]),
  PI: new Set(["fix", "recommended", "theta", "rho", "timeDistance"]),
  HA: new Set(["fix", "course", "timeDistance", "theta", "rho"]),
  HF: new Set(["fix", "course", "timeDistance", "theta", "rho"]),
  HM: new Set(["fix", "course", "timeDistance", "theta", "rho"]),
};

function writeLeg(row, indent = "        ", context = { previousPoint: null }) {
  const terminator = clean(row.path_termination);
  const allowed = LEG_ALLOWED[terminator];
  if (!allowed) return null;

  const rawFixIdent = sanitizeIdent(row.waypoint_identifier);
  const rawFixRegion =
    clean(row.waypoint_icao_code) || clean(context.defaultRegion);
  const rawFixType = fixTypeFromRefTable(row.waypoint_ref_table, rawFixIdent);
  const description = String(row.waypoint_description_code || "").padEnd(4, " ");
  const courseFlag = clean(row.course_flag).toUpperCase();
  const distanceOrTime = clean(row.route_distance_holding_distance_time).toUpperCase();
  const recommendedIdent = sanitizeIdent(row.recommended_navaid);
  const recommendedRegion = clean(row.recommended_navaid_icao_code);
  const centerPoint =
    asNumber(row.center_waypoint_latitude) !== null &&
    asNumber(row.center_waypoint_longitude) !== null
      ? [
          asNumber(row.center_waypoint_latitude),
          asNumber(row.center_waypoint_longitude),
        ]
      : null;
  const lookupPoint = (ident, region) => {
    if (!ident || !context.fixPoints) return null;
    const key = `${sanitizeIdent(ident).toUpperCase()}|${clean(region).toUpperCase()}`;
    return context.fixPoints.get(key) || null;
  };
  const currentPoint =
    rowPoint(row) ??
    lookupPoint(row.waypoint_identifier, row.waypoint_icao_code);
  const numericValue = (value) => {
    const number = asNumber(value);
    return number !== null && number !== 0 ? number : null;
  };
  const explicitCourse = asNumber(row.course);
  const computedCourse = bearingBetween(context.previousPoint, currentPoint);
  const course =
    explicitCourse !== null && explicitCourse !== 0
      ? explicitCourse
      : computedCourse ?? (explicitCourse === 0 ? 0 : null);
  const centerIdent = sanitizeIdent(row.center_waypoint);
  const centerRegion = clean(row.center_waypoint_icao_code);
  const usesCenterAsFix =
    !rawFixIdent && centerIdent && terminator === "RF";
  const usesRecommendedAsFix =
    !rawFixIdent && !usesCenterAsFix && recommendedIdent;
  const fixIdent = usesCenterAsFix
    ? centerIdent
    : usesRecommendedAsFix
      ? recommendedIdent
      : rawFixIdent;
  const fixRegion = usesCenterAsFix
    ? centerRegion
    : usesRecommendedAsFix
      ? recommendedRegion
      : rawFixRegion;
  const fixType = usesCenterAsFix
    ? fixTypeFromRefTable(row.center_waypoint_ref_table, centerIdent)
    : usesRecommendedAsFix
      ? fixTypeFromRefTable(
          row.recommended_navaid_ref_table,
          recommendedIdent,
        )
      : rawFixType;
  const centerBearing =
    centerPoint && currentPoint ? bearingBetween(centerPoint, currentPoint) : null;
  const previousBearing =
    context.previousPoint && currentPoint
      ? bearingBetween(context.previousPoint, currentPoint)
      : null;
  const previousDistance =
    context.previousPoint && currentPoint
      ? haversineNauticalMiles(
          context.previousPoint[0],
          context.previousPoint[1],
          currentPoint[0],
          currentPoint[1],
        )
      : null;
  const tangentCourse =
    centerBearing === null
      ? null
      : (centerBearing + (clean(row.turn_direction).toUpperCase() === "L" ? -90 : 90) + 360) %
        360;
  const rfDistance =
    terminator === "RF" && centerPoint && currentPoint
      ? Math.abs(haversineNauticalMiles(
          centerPoint[0],
          centerPoint[1],
          currentPoint[0],
          currentPoint[1],
        ))
      : null;
  const effectiveCourse =
    course !== null
      ? course
      : bearingBetween(context.previousPoint, currentPoint) ?? tangentCourse;
  const effectiveRecommendedIdent =
    recommendedIdent ||
    (["RF", "CD", "CI", "FA", "FC", "PI"].includes(terminator)
      ? centerIdent || fixIdent
      : "");
  const effectiveRecommendedRegion =
    recommendedRegion ||
    (["RF", "CD", "CI", "FA", "FC", "PI"].includes(terminator)
      ? centerRegion || fixRegion
      : "");
  const rawTimeDistanceValue =
    numericValue(row.distance_time) ??
    numericValue(row.route_distance_holding_distance_time) ??
    (allowed.has("timeDistance")
      ? previousDistance ?? numericValue(row.rho)
      : null);
  const timeDistanceValue =
    rawTimeDistanceValue !== null && Math.abs(rawTimeDistanceValue) >= 0.005
      ? rawTimeDistanceValue
      : null;
  let timeDistancePart = null;
  if (allowed.has("timeDistance") && timeDistanceValue !== null) {
    if (distanceOrTime === "T") {
      timeDistancePart = {
        name: "time",
        value: Number(timeDistanceValue.toFixed(2)).toString(),
      };
    } else {
      const distanceValue = nauticalMiles(timeDistanceValue);
      if (distanceValue !== null && distanceValue !== undefined) {
        timeDistancePart = { name: "distance", value: distanceValue };
      }
    }
  }
  const parts = {
    fix:
      fixIdent && allowed.has("fix")
        ? { type: fixType, region: fixRegion, ident: fixIdent }
        : null,
    course:
      effectiveCourse !== null && allowed.has("course")
        ? {
            name: courseFlag === "T" ? "trueCourse" : "magneticCourse",
            value: angle(effectiveCourse),
          }
        : null,
    theta:
      allowed.has("theta")
        ? angle(numericValue(row.theta) ?? centerBearing ?? previousBearing)
        : null,
    rho:
      allowed.has("rho")
        ? nauticalMiles(numericValue(row.rho) ?? rfDistance ?? previousDistance)
        : null,
    recommended:
      effectiveRecommendedIdent && allowed.has("recommended")
        ? {
            type: fixTypeFromRefTable(
              row.recommended_navaid_ref_table,
              effectiveRecommendedIdent,
            ),
            region: effectiveRecommendedRegion,
            ident: effectiveRecommendedIdent,
          }
        : null,
    timeDistance: timeDistancePart,
    distance:
      allowed.has("distance")
        ? nauticalMiles(
            numericValue(row.distance_time) ??
              numericValue(row.route_distance_holding_distance_time) ??
              (terminator === "RF" && numericValue(row.arc_radius) !== null
                ? numericValue(row.arc_radius) * (Math.PI / 2)
                : null),
          )
        : null,
    turn:
      allowed.has("turn")
        ? ["L", "R", "E"].includes(clean(row.turn_direction))
          ? clean(row.turn_direction)
          : terminator === "RF"
            ? "L"
            : null
        : null,
    radius: allowed.has("radius") ? nauticalMiles(numericValue(row.arc_radius)) : null,
    center:
      allowed.has("center") && centerIdent
        ? {
            type: fixTypeFromRefTable(row.center_waypoint_ref_table, centerIdent),
            region: centerRegion,
            ident: centerIdent,
          }
        : null,
    alt:
      allowed.has("alt") && numericValue(row.altitude1) !== null
        ? {
            descriptor: ["+", "-", "A", "B", "C", "G", "H", "I", "J", "V", " "].includes(
              clean(row.altitude_description),
            )
              ? clean(row.altitude_description)
              : "+",
            first: feet(numericValue(row.altitude1)),
            second: feet(numericValue(row.altitude2)),
          }
        : null,
    speed:
      allowed.has("speed") && numericValue(row.speed_limit) !== null
        ? {
            limit: Math.round(numericValue(row.speed_limit)),
            descriptor: ["-", "+", "@"].includes(clean(row.speed_limit_description))
              ? clean(row.speed_limit_description)
              : null,
          }
        : null,
  };
  if (
    ["HA", "HF", "HM"].includes(terminator) &&
    !parts.timeDistance
  ) {
    parts.timeDistance = { name: "time", value: "1" };
  }
  for (const requirement of LEG_REQUIRED[terminator]) {
    if (!parts[requirement]) return null;
  }

  const values = {
    type: terminator,
    flyOver: ["CF", "DF", "RF"].includes(terminator)
      ? description[2] === "Y"
        ? "TRUE"
        : "FALSE"
      : description[2] === "Y"
        ? "TRUE"
        : null,
    fixType: parts.fix?.type,
    fixRegion: parts.fix?.region,
    fixIdent: parts.fix?.ident,
    [parts.course?.name || "courseAttribute"]: parts.course?.value,
    theta: parts.theta,
    rho: parts.rho,
    recommendedType: parts.recommended?.type,
    recommendedRegion: parts.recommended?.region,
    recommendedIdent: parts.recommended?.ident,
    time:
      parts.timeDistance?.name === "time" ? parts.timeDistance.value : null,
    distance:
      parts.distance ??
      (parts.timeDistance?.name === "distance"
        ? parts.timeDistance.value
        : null),
    turnDirection: parts.turn,
    arcRadius: parts.radius,
    arcCenterFixType: parts.center?.type,
    arcCenterFixRegion: parts.center?.region,
    arcCenterFixIdent: parts.center?.ident,
    altitudeDescriptor: parts.alt?.descriptor,
    altitude1: parts.alt?.first,
    altitude2: null,
    speedLimit: parts.speed?.limit,
    speedLimitDescriptor: parts.speed?.descriptor,
    isIAF:
      context.iafRow !== undefined
        ? row === context.iafRow
          ? "TRUE"
          : null
        : ["A", "I"].includes(description[3])
          ? "TRUE"
          : null,
    isIF:
      context.ifRow !== undefined
        ? row === context.ifRow
          ? "TRUE"
          : null
        : terminator === "IF"
          ? "TRUE"
          : null,
    isFAF:
      context.fafRow !== undefined
        ? row === context.fafRow
          ? "TRUE"
          : null
        : description[3] === "F"
          ? "TRUE"
          : null,
    isMAP: description[3] === "M" ? "TRUE" : null,
  };
  if (currentPoint) context.previousPoint = currentPoint;
  return `${indent}<Leg${attributes(values)}/>`;
}

function writeLegSequence(
  rows,
  indent,
  startPoint = null,
  defaultRegion = null,
  options = {},
) {
  const context = { previousPoint: startPoint, defaultRegion, ...options };
  const lines = [];
  for (const row of rows) {
    const leg = writeLeg(row, indent, context);
    if (leg) lines.push(leg);
  }
  return { lines, lastPoint: context.previousPoint };
}

function transitionName(row) {
  return clean(row.transition_identifier);
}

function groupProcedureRows(rows) {
  const sorted = [...rows].sort(
    (a, b) =>
      transitionName(a).localeCompare(transitionName(b)) ||
      Number(a.seqno) - Number(b.seqno),
  );
  const transitions = new Map();
  const common = [];
  for (const row of sorted) {
    const name = transitionName(row);
    if (!name) {
      common.push(row);
    } else {
      if (!transitions.has(name)) transitions.set(name, []);
      transitions.get(name).push(row);
    }
  }
  return { common, transitions };
}

function writeTransitionLegs(rows, containerName, indent = "        ") {
  const lines = [`${indent}<${containerName}>`];
  for (const row of rows) {
    const leg = writeLeg(row, `${indent}  `);
    if (leg) lines.push(leg);
  }
  lines.push(`${indent}</${containerName}>`);
  return lines;
}

function mapComType(code) {
  const mapping = {
    APP: "APPROACH",
    ASOS: "ASOS",
    ATI: "ATIS",
    ATIS: "ATIS",
    AWOS: "AWOS",
    CTR: "CENTER",
    CENTER: "CENTER",
    CLD: "CLEARANCE",
    CTAF: "CTAF",
    DEP: "DEPARTURE",
    GND: "GROUND",
    MUL: "MULTICOM",
    TWR: "TOWER",
    UNI: "UNICOM",
  };
  return mapping[clean(code).toUpperCase()] || null;
}

function writeCom(row) {
  const type = mapComType(row.communication_type);
  const frequency = asNumber(row.communication_frequency);
  if (!type || frequency === null || frequency < 118 || frequency > 136.99) {
    return null;
  }
  return `      <Com${attributes({
    frequency: fixed(frequency, 3),
    type,
    name: clean(row.callsign) || null,
  })}/>`;
}

function writeIls(row) {
  if (
    asNumber(row.llz_latitude) === null ||
    asNumber(row.llz_longitude) === null
  ) {
    return null;
  }
  const bearing =
    asNumber(row.llz_truebearing) ?? asNumber(row.llz_bearing) ?? 0;
  const lines = [
    `      <Ils${attributes({
      lat: fixed(row.llz_latitude),
      lon: fixed(row.llz_longitude),
      alt: feet(row.gs_elevation),
      heading: angle(bearing),
      frequency: fixed(row.llz_frequency, 3),
      range: "27N",
      magvar: "0",
      ident: clean(row.llz_identifier),
      width: angle(row.llz_width),
      name: clean(row.llz_identifier),
      backCourse: "FALSE",
      trueReferenced: "TRUE",
    })}>`,
  ];
  if (
    asNumber(row.gs_latitude) !== null &&
    asNumber(row.gs_longitude) !== null
  ) {
    lines.push(
      `        <GlideSlope${attributes({
        lat: fixed(row.gs_latitude),
        lon: fixed(row.gs_longitude),
        alt: feet(row.gs_elevation),
        pitch: angle(row.gs_angle),
        range: "18N",
      })}/>`,
    );
  }
  lines.push("      </Ils>");
  return lines.join("\n");
}

function approachTypeFromIdentifier(identifier) {
  const first = clean(identifier).charAt(0).toUpperCase();
  const mapping = {
    A: "LDA",
    B: "LOCALIZER_BACKCOURSE",
    D: "VORDME",
    G: "GPS",
    H: "RNAV",
    I: "ILS",
    L: "LOCALIZER",
    N: "NDB",
    P: "GPS",
    R: "RNAV",
    S: "SDF",
    V: "VOR",
  };
  return mapping[first] || "RNAV";
}

function parseApproachIdentifier(identifier) {
  const value = clean(identifier).toUpperCase();
  const suffixMatch = value.match(/-([A-Z])$/);
  const core = suffixMatch ? value.slice(0, -2) : value;
  const runwayChunk = core.slice(1, 4).replace(/[^0-9A-Z]/g, "");
  const runwayMatch = runwayChunk.match(/^(\d{1,2})([LRCWAB]?)/);
  const runway = runwayMatch
    ? runwayMatch[1].padStart(2, "0")
    : core.slice(1, 3).match(/^\d{1,2}$/)?.[0] || null;
  const designator = runwayMatch?.[2] || "NONE";
  return {
    runway,
    designator,
    suffix: suffixMatch?.[1] || null,
  };
}

function splitMissedApproach(rows) {
  let missedStart = -1;
  for (let index = 0; index < rows.length; index += 1) {
    const description = String(rows[index].waypoint_description_code || "").padEnd(4, " ");
    if (
      description[3] === "M" ||
      clean(rows[index].waypoint_ref_table).toUpperCase() === "PG"
    ) {
      missedStart = index + 1;
      break;
    }
  }
  if (missedStart < 0) {
    missedStart = rows.findIndex((row) =>
      ["HM", "HA"].includes(clean(row.path_termination)),
    );
    if (missedStart < 0) missedStart = rows.length;
  }
  return [rows.slice(0, missedStart), rows.slice(missedStart)];
}

function writeDeparture(identifier, rows, defaultRegion, fixPoints = null) {
  const procedureName = sanitizeProcedureName(identifier);
  if (!procedureName) return null;
  const { common, transitions } = groupProcedureRows(rows);
  const lines = [`      <Departure name="${procedureName}">`, "        <RunwayTransitions>"];
  for (const [name, transitionRows] of transitions) {
    if (!/^RW/i.test(name)) continue;
    const parsed = parseRunwayIdentifier(name);
    if (!parsed) continue;
    lines.push(
      `          <RunwayTransitionLegs${attributes({
        number: parsed.runwayNumber,
        designator: parsed.designator,
      })}>`,
    );
    lines.push(
      ...writeLegSequence(transitionRows, "            ", null, defaultRegion, fixPoints ? { fixPoints } : {})
        .lines,
    );
    lines.push("          </RunwayTransitionLegs>");
  }
  lines.push("        </RunwayTransitions>");
  lines.push("        <CommonRouteLegs>");
  lines.push(
    ...writeLegSequence(common, "          ", null, defaultRegion, fixPoints ? { fixPoints } : {}).lines,
  );
  lines.push("        </CommonRouteLegs>");
  lines.push("        <EnrouteTransitions>");
  for (const [name, transitionRows] of transitions) {
    if (/^RW/i.test(name)) continue;
    lines.push(
      `          <EnrouteTransitionLegs${attributes({
        name: sanitizeProcedureName(name).slice(0, 5),
      })}>`,
    );
    lines.push(
      ...writeLegSequence(transitionRows, "            ", null, defaultRegion, fixPoints ? { fixPoints } : {})
        .lines,
    );
    lines.push("          </EnrouteTransitionLegs>");
  }
  lines.push("        </EnrouteTransitions>");
  lines.push("      </Departure>");
  return lines.join("\n");
}

function writeArrival(identifier, rows, defaultRegion, fixPoints = null) {
  const procedureName = sanitizeProcedureName(identifier);
  if (!procedureName) return null;
  const { common, transitions } = groupProcedureRows(rows);
  const lines = [`      <Arrival name="${procedureName}">`];
  lines.push("        <EnrouteTransitions>");
  for (const [name, transitionRows] of transitions) {
    if (/^RW/i.test(name)) continue;
    lines.push(
      `          <EnrouteTransitionLegs${attributes({
        name: sanitizeProcedureName(name).slice(0, 5),
      })}>`,
    );
    lines.push(
      ...writeLegSequence(transitionRows, "            ", null, defaultRegion, fixPoints ? { fixPoints } : {})
        .lines,
    );
    lines.push("          </EnrouteTransitionLegs>");
  }
  lines.push("        </EnrouteTransitions>");
  lines.push("        <CommonRouteLegs>");
  lines.push(
    ...writeLegSequence(common, "          ", null, defaultRegion, fixPoints ? { fixPoints } : {}).lines,
  );
  lines.push("        </CommonRouteLegs>");
  lines.push("        <RunwayTransitions>");
  for (const [name, transitionRows] of transitions) {
    if (!/^RW/i.test(name)) continue;
    const parsed = parseRunwayIdentifier(name);
    if (!parsed) continue;
    lines.push(
      `          <RunwayTransitionLegs${attributes({
        number: parsed.runwayNumber,
        designator: parsed.designator,
      })}>`,
    );
    lines.push(
      ...writeLegSequence(transitionRows, "            ", null, defaultRegion, fixPoints ? { fixPoints } : {})
        .lines,
    );
    lines.push("          </RunwayTransitionLegs>");
  }
  lines.push("        </RunwayTransitions>");
  lines.push("      </Arrival>");
  return lines.join("\n");
}

function rowPoint(row) {
  const latitude = asNumber(row.waypoint_latitude);
  const longitude = asNumber(row.waypoint_longitude);
  return latitude !== null && longitude !== null ? [latitude, longitude] : null;
}

function destinationPoint(latitude, longitude, bearing, distanceNm) {
  if (
    latitude === null ||
    longitude === null ||
    bearing === null ||
    distanceNm === null
  ) {
    return null;
  }
  const toRadians = Math.PI / 180;
  const angular = (distanceNm * 1852) / 6371000;
  const heading = bearing * toRadians;
  const lat1 = latitude * toRadians;
  const lon1 = longitude * toRadians;
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angular) +
      Math.cos(lat1) * Math.sin(angular) * Math.cos(heading),
  );
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(heading) * Math.sin(angular) * Math.cos(lat1),
      Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2),
    );
  return [lat2 / toRadians, ((lon2 / toRadians + 540) % 360) - 180];
}

function buildFixPoints(airport, data) {
  const points = new Map();
  const region = clean(airport.icao_code).toUpperCase();
  const add = (ident, fixRegion, latitude, longitude) => {
    const cleanIdent = sanitizeIdent(ident).toUpperCase();
    if (!cleanIdent) return;
    const lat = asNumber(latitude);
    const lon = asNumber(longitude);
    if (lat === null || lon === null) return;
    const keys = [
      `${cleanIdent}|${clean(fixRegion).toUpperCase()}`,
      `${cleanIdent}|${region}`,
    ];
    for (const key of keys) {
      if (!points.has(key)) points.set(key, [lat, lon]);
    }
  };
  for (const row of data.terminalWaypoints) {
    add(
      row.waypoint_identifier,
      row.icao_code,
      row.waypoint_latitude,
      row.waypoint_longitude,
    );
  }
  for (const row of data.terminalNdb) {
    add(
      row.navaid_identifier,
      row.icao_code,
      row.navaid_latitude,
      row.navaid_longitude,
    );
  }
  for (const row of data.runways) {
    const parsed = parseRunwayIdentifier(row.runway_identifier);
    if (!parsed) continue;
    const designator = parsed.designator === "NONE" ? "" : parsed.designator;
    add(
      `RW${parsed.runwayNumber}${designator}`,
      region,
      row.runway_latitude,
      row.runway_longitude,
    );
    const heading = asNumber(row.runway_true_bearing);
    const length = asNumber(row.runway_length);
    if (heading === null || length === null) continue;
    const oppositeNumber = String(
      ((Number(parsed.runwayNumber) + 17) % 36) + 1,
    ).padStart(2, "0");
    const oppositeDesignator =
      designator === "L" ? "R" : designator === "R" ? "L" : designator;
    const end = destinationPoint(
      asNumber(row.runway_latitude),
      asNumber(row.runway_longitude),
      heading,
      length / 6076.12,
    );
    if (end) {
      add(`RW${oppositeNumber}${oppositeDesignator}`, region, end[0], end[1]);
    }
  }
  return points;
}

function createFixLookup(
  airport,
  data,
  globalFixPoints = null,
  globalFixPointsByIdent = null,
) {
  const local = buildFixPoints(airport, data);
  return {
    get(key) {
      if (local.has(key)) return local.get(key);
      if (globalFixPoints && globalFixPoints.has(key)) {
        return globalFixPoints.get(key);
      }
      if (globalFixPointsByIdent) {
        const ident = String(key).split("|")[0];
        const point = globalFixPointsByIdent.get(ident);
        if (point) return point;
      }
      return undefined;
    },
  };
}
function lookupFixPoint(fixPoints, ident, region) {
  if (!fixPoints || !ident) return null;
  const key = `${sanitizeIdent(ident).toUpperCase()}|${clean(region).toUpperCase()}`;
  return fixPoints.get(key) || null;
}

function isRunwayLeg(row) {
  return /^RW\d/i.test(sanitizeIdent(row.waypoint_identifier));
}

function descriptionCode(row) {
  return String(row.waypoint_description_code || "").padEnd(4, " ");
}

function numericCourse(row) {
  const value = asNumber(row.course);
  return value !== null && value !== 0 ? value : null;
}

function finalApproachCourse(rows, fixPoints = null) {
  let previous = null;
  for (const row of rows) {
    const point =
      rowPoint(row) ??
      lookupFixPoint(fixPoints, row.waypoint_identifier, row.waypoint_icao_code);
    if (!point) continue;
    if (previous && isRunwayLeg(row)) {
      return bearingBetween(previous, point);
    }
    previous = point;
  }
  const points = rows
    .map(
      (row) =>
        rowPoint(row) ??
        lookupFixPoint(fixPoints, row.waypoint_identifier, row.waypoint_icao_code),
    )
    .filter(Boolean);
  if (points.length >= 2) {
    return bearingBetween(points[points.length - 2], points[points.length - 1]);
  }
  return null;
}

function pickFinalApproachFix(rows) {
  const mapIndex = rows.findIndex(
    (row) => descriptionCode(row)[3] === "M" || isRunwayLeg(row),
  );
  const candidates = [];
  rows.forEach((row, index) => {
    if (descriptionCode(row)[3] !== "F") return;
    if (mapIndex >= 0 && index >= mapIndex) return;
    candidates.push(row);
  });
  if (candidates.length > 0) return candidates[candidates.length - 1];
  if (mapIndex > 0) return rows[mapIndex - 1];
  if (rows.length >= 2) return rows[rows.length - 2];
  return null;
}

function pickInitialFix(rows) {
  const explicit = rows.find(
    (row) =>
      descriptionCode(row)[3] === "I" ||
      clean(row.path_termination).toUpperCase() === "IF",
  );
  return explicit || rows[0] || null;
}

function writeApproach(identifier, rows, defaultRegion, fixPoints = null) {
  const { common, transitions } = groupProcedureRows(rows);
  const reference = [...common, ...[...transitions.values()].flat()].find(
    (row) =>
      sanitizeIdent(row.waypoint_identifier) &&
      clean(row.waypoint_icao_code),
  );
  if (!reference) return null;
  const parsedIdentifier = parseApproachIdentifier(identifier);
  const runwayFromFix = [...common, ...[...transitions.values()].flat()]
    .map((row) => clean(row.waypoint_identifier).match(/^RW(\d{1,2})([LRCWAB]?)$/i))
    .find(Boolean);
  const runway = runwayFromFix
    ? runwayFromFix[1].padStart(2, "0")
    : parsedIdentifier.runway;
  const designator = runwayFromFix
    ? runwayFromFix[2]?.toUpperCase() || "NONE"
    : parsedIdentifier.designator;
  const [mainRows, missedRows] = splitMissedApproach(common);
  const requiresAuthorization = rows.some(
    (row) => clean(row.authorization_required).toUpperCase() === "Y",
  );
  const approachHeading =
    finalApproachCourse(mainRows, fixPoints) ??
    angle(common.find((row) => numericCourse(row) !== null)?.course);
  const fafRow = pickFinalApproachFix(mainRows);
  const ifRow = pickInitialFix(mainRows);
  const lines = [
    `      <Approach${attributes({
      type: approachTypeFromIdentifier(identifier),
      runway,
      designator,
      suffix: parsedIdentifier.suffix,
      gpsOverlay: "FALSE",
      fixType: navigationFixType(
        reference.waypoint_ref_table,
        reference.waypoint_identifier,
      ),
      fixRegion: clean(reference.waypoint_icao_code),
      fixIdent: sanitizeIdent(reference.waypoint_identifier),
      altitude: feet(reference.altitude1) || "0F",
      heading: angle(approachHeading) || "0",
      missedAltitude: feet(reference.altitude1) || "0F",
      rnpAr: requiresAuthorization ? "TRUE" : null,
      rnpArMissed: requiresAuthorization ? "TRUE" : null,
    })}>`,
    "        <ApproachLegs>",
  ];
  const mainSequence = writeLegSequence(
    mainRows,
    "          ",
    null,
    defaultRegion,
    {
      ...(fafRow ? { fafRow } : {}),
      ...(ifRow ? { ifRow } : {}),
      ...(fixPoints ? { fixPoints } : {}),
    },
  );
  lines.push(...mainSequence.lines);
  lines.push("        </ApproachLegs>");
  if (missedRows.length > 0) {
    lines.push("        <MissedApproachLegs>");
    lines.push(
      ...writeLegSequence(
        missedRows,
        "          ",
        mainSequence.lastPoint,
        defaultRegion,
      ).lines,
    );
    lines.push("        </MissedApproachLegs>");
  }
  for (const [name, transitionRows] of transitions) {
    if (!transitionRows.length) continue;
    const first = transitionRows[0];
    lines.push(
      `        <Transition${attributes({
        transitionType: "FULL",
        name: sanitizeProcedureName(name).slice(0, 5),
        fixType: navigationFixType(
          first.waypoint_ref_table,
          first.waypoint_identifier,
        ),
        fixRegion: clean(first.waypoint_icao_code),
        fixIdent: sanitizeIdent(first.waypoint_identifier),
        altitude: feet(first.altitude1) || "0F",
      })}>`,
    );
    lines.push("          <TransitionLegs>");
    lines.push(
      ...writeLegSequence(transitionRows, "            ", null, defaultRegion, {
        ...(fixPoints ? { fixPoints } : {}),
        iafRow: transitionRows[0],
      }).lines,
    );
    lines.push("          </TransitionLegs>");
    lines.push("        </Transition>");
  }
  lines.push("      </Approach>");
  return lines.join("\n");
}

function groupByProcedure(rows) {
  const procedures = new Map();
  for (const row of rows) {
    const identifier = clean(row.procedure_identifier);
    if (!identifier) continue;
    if (!procedures.has(identifier)) procedures.set(identifier, []);
    procedures.get(identifier).push(row);
  }
  const supportedTerminators = new Set([
    "CA",
    "CF",
    "DF",
    "HM",
    "IF",
    "RF",
    "TF",
    "VA",
  ]);
  for (const [identifier, procedureRows] of procedures) {
    if (
      procedureRows.some(
        (row) => !supportedTerminators.has(clean(row.path_termination)),
      )
    ) {
      procedures.delete(identifier);
    }
  }
  return procedures;
}

function writeAirport(airport, data, cycle, globalFixPoints = null, globalFixPointsByIdent = null) {
  const lines = [
    ...xmlHeader(cycle),
    `  <Airport${attributes({
      ident: airport.airport_identifier,
      region: clean(airport.icao_code),
      regionCode: clean(airport.icao_code),
      country: clean(airport.country),
      city: clean(airport.city),
      name: clean(airport.airport_name),
      lat: fixed(airport.airport_ref_latitude),
      lon: fixed(airport.airport_ref_longitude),
      alt: feet(airport.elevation),
      magvar: angle(airport.magnetic_variation),
      transitionAltitude: feet(airport.transition_altitude),
      transitionLevel: feet(airport.transition_level),
    })}>`,
  ];

  const fixPoints = createFixLookup(airport, data, globalFixPoints, globalFixPointsByIdent);
  for (const pair of pairRunways(data.runways)) {
    lines.push(writeRunway(pair));
  }
  const seenIls = new Set();
  for (const row of data.ils) {
    const ilsKey = `${clean(row.llz_identifier)}|${clean(row.llz_frequency)}|${clean(row.runway_identifier)}`;
    if (seenIls.has(ilsKey)) continue;
    seenIls.add(ilsKey);
    const ils = writeIls(row);
    if (ils) lines.push(ils);
  }
  for (const row of data.communications) {
    const communication = writeCom(row);
    if (communication) lines.push(communication);
  }
  for (const row of data.terminalWaypoints) {
    lines.push(
      writeWaypoint(
        {
          ...row,
          latitude: row.waypoint_latitude,
          longitude: row.waypoint_longitude,
        },
        [],
        "      ",
      ),
    );
  }
  for (const row of data.terminalNdb) {
    lines.push(writeNdb(row).replace(/^  /, "      "));
  }
  for (const [identifier, rows] of groupByProcedure(data.sids)) {
    const departure = writeDeparture(identifier, rows, clean(airport.icao_code), fixPoints);
    if (departure) lines.push(departure);
  }
  for (const [identifier, rows] of groupByProcedure(data.stars)) {
    const arrival = writeArrival(identifier, rows, clean(airport.icao_code), fixPoints);
    if (arrival) lines.push(arrival);
  }
  for (const [identifier, rows] of groupByProcedure(data.iaps)) {
    const approach = writeApproach(identifier, rows, clean(airport.icao_code), fixPoints);
    if (approach) lines.push(approach);
  }

  lines.push("  </Airport>", xmlFooter());
  return lines.join("\n");
}

function airportTile(airport) {
  return qmidFromCoordinates(
    asNumber(airport.airport_ref_latitude),
    asNumber(airport.airport_ref_longitude),
  );
}

function ensureList(map, key) {
  if (!map.has(key)) map.set(key, []);
  return map.get(key);
}

function pushTo(map, key, value) {
  ensureList(map, key).push(value);
}

function writeTextFile(file, text) {
  mkdirFor(file);
  fs.writeFileSync(file, text, "utf8");
}

function buildRouteFragments(airwayRows, waypointByKey) {
  const byRoute = new Map();
  for (const row of airwayRows) {
    const route = clean(row.route_identifier);
    if (!route) continue;
    if (!byRoute.has(route)) byRoute.set(route, []);
    byRoute.get(route).push(row);
  }
  for (const rows of byRoute.values()) {
    rows.sort((a, b) => Number(a.seqno) - Number(b.seqno));
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      const ident = clean(row.waypoint_identifier);
      const region = clean(row.icao_code);
      if (!ident) continue;
      const key = `${ident}|${region}`;
      let waypoint = waypointByKey.get(key);
      if (!waypoint && isPresent(row.waypoint_latitude) && isPresent(row.waypoint_longitude)) {
        waypoint = {
          latitude: asNumber(row.waypoint_latitude),
          longitude: asNumber(row.waypoint_longitude),
          waypoint_identifier: ident,
          icao_code: region,
          magnetic_variation: null,
          routes: [],
        };
        waypointByKey.set(key, waypoint);
      }
      if (!waypoint) continue;
      const previousRow = index > 0 ? rows[index - 1] : null;
      const nextRow = index + 1 < rows.length ? rows[index + 1] : null;
      waypoint.routes.push({
        name: clean(row.route_identifier),
        routeType: "BOTH",
        previous: previousRow
          ? {
              ident: clean(previousRow.waypoint_identifier),
              region: clean(previousRow.icao_code),
              minimumAltitude: previousRow.minimum_altitude1,
            }
          : null,
        next: nextRow
          ? {
              ident: clean(nextRow.waypoint_identifier),
              region: clean(nextRow.icao_code),
              minimumAltitude: nextRow.minimum_altitude1,
            }
          : null,
      });
    }
  }
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv);
  } catch (error) {
    console.error(error.message);
    usage();
    process.exitCode = 1;
    return;
  }
  if (!fs.existsSync(options.source)) {
    console.error(`Source database does not exist: ${options.source}`);
    process.exitCode = 1;
    return;
  }
  fs.mkdirSync(options.output, { recursive: true });
  fs.rmSync(
    path.join(options.output, "PackageSources", "navdata"),
    { recursive: true, force: true },
  );

  const db = new DatabaseSync(options.source, { readOnly: true });
  const header = db.prepare("SELECT * FROM tbl_hdr_header LIMIT 1").get();
  const cycle = parseCycle(header);
  const airports = db
    .prepare(
      `SELECT airport_identifier, airport_name, airport_ref_latitude,
              airport_ref_longitude, airport_type, area_code, ata_iata_code,
              city, country, elevation, icao_code, magnetic_variation,
              transition_altitude, transition_level
       FROM tbl_pa_airports`,
    )
    .all()
    .filter(
      (airport) =>
        (!options.airportFilter ||
          options.airportFilter.has(
            clean(airport.airport_identifier).toUpperCase(),
          )) &&
        !options.airportExclusions.has(
          clean(airport.airport_identifier).toUpperCase(),
        ),
    );
  const airportIds = new Set(
    airports.map((airport) => clean(airport.airport_identifier).toUpperCase()),
  );
  const airportData = new Map();
  for (const airport of airports) {
    airportData.set(airport.airport_identifier, {
      runways: [],
      ils: [],
      communications: [],
      terminalWaypoints: [],
      terminalNdb: [],
      sids: [],
      stars: [],
      iaps: [],
    });
  }

  const loadAirportRows = (sql, key) => {
    for (const row of db.prepare(sql).iterate()) {
      if (airportIds.has(clean(row.airport_identifier).toUpperCase())) {
        airportData.get(row.airport_identifier)[key].push(row);
      }
    }
  };

  loadAirportRows(
    `SELECT airport_identifier, runway_identifier, runway_latitude,
            runway_longitude, landing_threshold_elevation, runway_length,
            runway_width, runway_true_bearing, runway_magnetic_bearing,
            surface_code, traffic_pattern, traffic_pattern_altitude
     FROM tbl_pg_runways`,
    "runways",
  );
  loadAirportRows(
    `SELECT airport_identifier, gs_angle, gs_elevation, gs_latitude,
            gs_longitude, llz_bearing, llz_frequency, llz_identifier,
            llz_latitude, llz_longitude, llz_truebearing, llz_width,
            runway_identifier, station_declination
     FROM tbl_pi_localizers_glideslopes`,
    "ils",
  );
  loadAirportRows(
    `SELECT airport_identifier, callsign, communication_frequency,
            communication_type
     FROM tbl_pv_airport_communication`,
    "communications",
  );
  loadAirportRows(
    `SELECT airport_identifier, icao_code, navaid_class, navaid_frequency,
            navaid_identifier, navaid_latitude, navaid_longitude,
            navaid_name, magnetic_variation, range
     FROM tbl_pn_terminal_ndbnavaids`,
    "terminalNdb",
  );

  const terminalWaypointByIdentifier = new Map();
  for (const row of db
    .prepare(
      `SELECT region_code, icao_code, magnetic_variation,
              waypoint_identifier, waypoint_latitude, waypoint_longitude,
              waypoint_name, waypoint_type
       FROM tbl_pc_terminal_waypoints`,
    )
    .iterate()) {
    const airportIdentifier = clean(row.region_code).toUpperCase();
    if (!airportIds.has(airportIdentifier)) continue;
    const key = `${airportIdentifier}|${clean(row.waypoint_identifier)}`;
    if (terminalWaypointByIdentifier.has(key)) continue;
    terminalWaypointByIdentifier.set(key, row);
    airportData.get(airportIdentifier).terminalWaypoints.push(row);
  }

  const procedureColumns = `airport_identifier, procedure_identifier,
    transition_identifier, seqno, route_type, path_termination,
    waypoint_icao_code, waypoint_identifier, waypoint_ref_table,
    waypoint_description_code, recommended_navaid,
    recommended_navaid_icao_code, recommended_navaid_ref_table,
    center_waypoint, center_waypoint_icao_code, center_waypoint_ref_table,
    center_waypoint_latitude, center_waypoint_longitude,
    turn_direction, course_flag, course, distance_time,
    route_distance_holding_distance_time, theta, rho, rnp, arc_radius,
    altitude_description, altitude1, altitude2, speed_limit,
    speed_limit_description, vertical_angle, authorization_required`;
  loadAirportRows(`SELECT ${procedureColumns} FROM tbl_pd_sids`, "sids");
  loadAirportRows(`SELECT ${procedureColumns} FROM tbl_pe_stars`, "stars");
  loadAirportRows(`SELECT ${procedureColumns} FROM tbl_pf_iaps`, "iaps");

  const counts = {
    airports: 0,
    runways: 0,
    ils: 0,
    departures: 0,
    arrivals: 0,
    approaches: 0,
    terminalWaypoints: 0,
    terminalNdb: 0,
    vors: 0,
    ndbs: 0,
    waypoints: 0,
    routes: 0,
    sourceFiles: 0,
  };

  const globalFixPoints = new Map();
  const globalFixPointsByIdent = new Map();
  const addGlobalFixPoint = (ident, region, latitude, longitude) => {
    const cleanIdent = sanitizeIdent(ident).toUpperCase();
    if (!cleanIdent) return;
    const lat = asNumber(latitude);
    const lon = asNumber(longitude);
    if (lat === null || lon === null) return;
    const key = `${cleanIdent}|${clean(region).toUpperCase()}`;
    if (!globalFixPoints.has(key)) globalFixPoints.set(key, [lat, lon]);
    if (!globalFixPointsByIdent.has(cleanIdent)) {
      globalFixPointsByIdent.set(cleanIdent, [lat, lon]);
    }
  };
  if (!options.skipEnroute) {
    for (const row of db
      .prepare(
        `SELECT icao_code, waypoint_identifier, waypoint_latitude,
                waypoint_longitude
         FROM tbl_ea_enroute_waypoints`,
      )
      .iterate()) {
      addGlobalFixPoint(
        row.waypoint_identifier,
        row.icao_code,
        row.waypoint_latitude,
        row.waypoint_longitude,
      );
    }
  }
  for (const row of db
    .prepare(
      `SELECT icao_code, navaid_identifier, navaid_latitude, navaid_longitude
       FROM tbl_d_vhfnavaids`,
    )
    .iterate()) {
    addGlobalFixPoint(
      row.navaid_identifier,
      row.icao_code,
      row.navaid_latitude,
      row.navaid_longitude,
    );
  }
  for (const row of db
    .prepare(
      `SELECT icao_code, navaid_identifier, navaid_latitude, navaid_longitude
       FROM tbl_db_enroute_ndbnavaids`,
    )
    .iterate()) {
    addGlobalFixPoint(
      row.navaid_identifier,
      row.icao_code,
      row.navaid_latitude,
      row.navaid_longitude,
    );
  }
  const airportBuckets = new Map();
  if (!options.skipAirports) {
    for (const airport of airports) {
      const qmid = airportTile(airport);
      if (!qmid) continue;
      const data = airportData.get(airport.airport_identifier);
      pushTo(airportBuckets, qmid.grid, {
        qmid,
        airport,
        data,
      });
      counts.airports += 1;
      counts.runways += pairRunways(data.runways).length;
      counts.ils += data.ils.length;
      counts.departures += groupByProcedure(data.sids).size;
      counts.arrivals += groupByProcedure(data.stars).size;
      counts.approaches += groupByProcedure(data.iaps).size;
      counts.terminalWaypoints += data.terminalWaypoints.length;
      counts.terminalNdb += data.terminalNdb.length;
    }
  }

  for (const [grid, entries] of airportBuckets) {
    const qmid = entries[0].qmid;
    const filename = `APX${grid}0.xml`;
    const lines = [];
    for (const entry of entries) {
      const document = writeAirport(entry.airport, entry.data, cycle, globalFixPoints, globalFixPointsByIdent);
      const inner = document
        .split("\n")
        .filter((line) => !line.startsWith("<?xml") && !line.startsWith("<FSData"))
        .slice(0, -1)
        .join("\n");
      lines.push(inner);
    }
    const text = [...xmlHeader(cycle), ...lines, xmlFooter()].join("\n");
    writeTextFile(sourcePath(options.output, "APX", qmid, filename), text);
    counts.sourceFiles += 1;
  }

  const navaidRows = [];
  for (const row of db
    .prepare(
      `SELECT airport_identifier, icao_code, navaid_class, navaid_frequency,
              navaid_identifier, navaid_latitude, navaid_longitude,
              navaid_name, magnetic_variation, range, dme_latitude,
              dme_longitude, dme_elevation
       FROM tbl_d_vhfnavaids`,
    )
    .iterate()) {
    const code = clean(row.navaid_class);
    const first = code.charAt(0);
    if (!["V", "D", "T"].includes(first)) continue;
    if (asNumber(row.navaid_latitude) === null || asNumber(row.navaid_longitude) === null) {
      continue;
    }
    if (
      options.airportFilter &&
      isPresent(row.airport_identifier) &&
      !airportIds.has(clean(row.airport_identifier))
    ) {
      continue;
    }
    navaidRows.push({ ...row, sourceType: "VOR" });
  }
  for (const row of db
    .prepare(
      `SELECT icao_code, navaid_class, navaid_frequency,
              navaid_identifier, navaid_latitude, navaid_longitude,
              navaid_name, magnetic_variation, range
       FROM tbl_db_enroute_ndbnavaids`,
    )
    .iterate()) {
    if (asNumber(row.navaid_latitude) === null || asNumber(row.navaid_longitude) === null) {
      continue;
    }
    navaidRows.push({ ...row, sourceType: "NDB" });
  }

  const waypointByKey = new Map();
  if (!options.skipEnroute) {
    for (const row of db
      .prepare(
        `SELECT area_code, icao_code, magnetic_variation, waypoint_identifier,
                waypoint_latitude, waypoint_longitude, waypoint_name,
                waypoint_type, waypoint_usage
         FROM tbl_ea_enroute_waypoints`,
      )
      .iterate()) {
      const ident = clean(row.waypoint_identifier);
      const region = clean(row.icao_code);
      if (!ident) continue;
      waypointByKey.set(`${ident}|${region}`, {
        latitude: asNumber(row.waypoint_latitude),
        longitude: asNumber(row.waypoint_longitude),
        waypoint_identifier: ident,
        icao_code: region,
        magnetic_variation: asNumber(row.magnetic_variation),
        routes: [],
      });
    }
    buildRouteFragments(
      db
        .prepare(
          `SELECT route_identifier, seqno, route_type, icao_code,
                  waypoint_identifier, waypoint_latitude, waypoint_longitude,
                  waypoint_ref_table, minimum_altitude1
           FROM tbl_er_enroute_airways`,
        )
        .iterate(),
      waypointByKey,
    );
  }

  const naxBuckets = new Map();
  if (!options.skipEnroute) {
    for (const row of navaidRows) {
      const qmid = qmidFromCoordinates(
        asNumber(row.navaid_latitude),
        asNumber(row.navaid_longitude),
      );
      if (!qmid) continue;
      pushTo(naxBuckets, qmid.grid, { qmid, kind: row.sourceType, row });
      if (row.sourceType === "VOR") counts.vors += 1;
      else counts.ndbs += 1;
    }
    for (const row of waypointByKey.values()) {
      if (asNumber(row.latitude) === null || asNumber(row.longitude) === null) continue;
      const qmid = qmidFromCoordinates(row.latitude, row.longitude);
      if (!qmid) continue;
      pushTo(naxBuckets, qmid.grid, { qmid, kind: "WAYPOINT", row });
      counts.waypoints += 1;
      counts.routes += row.routes.length;
    }
  }

  for (const [grid, entries] of naxBuckets) {
    const qmid = entries[0].qmid;
    const lines = [...xmlHeader(cycle)];
    for (const entry of entries) {
      if (entry.kind === "VOR") lines.push(writeVor(entry.row));
      if (entry.kind === "NDB") lines.push(writeNdb(entry.row));
      if (entry.kind === "WAYPOINT") lines.push(writeWaypoint(entry.row, entry.row.routes));
    }
    lines.push(xmlFooter());
    const filename = `NAX${grid}0.xml`;
    writeTextFile(sourcePath(options.output, "NAX", qmid, filename), lines.join("\n"));
    counts.sourceFiles += 1;
  }

  const cycleXml = [
    ...xmlHeader(cycle),
    `  <AiracCycle cycleBegin="${formatCycleDate(cycle.effectiveFrom)}" cycleEnd="${formatCycleDate(
      cycle.effectiveTo,
    )}" cycleNumber="${escapeXml(cycle.cycleNumber)}"/>`,
    xmlFooter(),
  ].join("\n");
  writeTextFile(
    path.join(options.output, "PackageSources", "navdata", "world", "AIRACCycle.xml"),
    cycleXml,
  );
  counts.sourceFiles += 1;

  const packageDefinition = `<?xml version="1.0" encoding="utf-8"?>
<AssetPackage Version="0.1.0" Name="${PACKAGE_NAME}">
  <ItemSettings>
    <ContentType>SCENERY</ContentType>
    <Title>${PACKAGE_TITLE} - AIRAC ${escapeXml(cycle.cycle)}</Title>
    <Manufacturer>Navigraph / Jeppesen data</Manufacturer>
    <Creator>DFDv2 to MSFS converter</Creator>
    <Description>DFDv2 ARINC-derived navigation data converted to native MSFS 2024 BGL sources.</Description>
    <PackageOrderHint>CUSTOM_NAVDATA</PackageOrderHint>
  </ItemSettings>
  <Flags>
    <VisibleInStore>false</VisibleInStore>
    <CanBeReferenced>false</CanBeReferenced>
  </Flags>
  <AssetGroups>
    <AssetGroup Name="navdata">
      <Type>BGL</Type>
      <Flags>
        <FSXCompatibility>false</FSXCompatibility>
      </Flags>
      <AssetDir>PackageSources\\navdata</AssetDir>
      <OutputDir>scenery</OutputDir>
    </AssetGroup>
  </AssetGroups>
</AssetPackage>
`;
  writeTextFile(
    path.join(options.output, "PackageDefinitions", `${PACKAGE_NAME}.xml`),
    packageDefinition,
  );
  const projectDefinition = `<?xml version="1.0" encoding="utf-8"?>
<Project Version="2" Name="dfdv2msfs2024" FolderName="Packages">
  <OutputDirectory>.</OutputDirectory>
  <TemporaryOutputDirectory>_PackageInt</TemporaryOutputDirectory>
  <Packages>
    <Package>PackageDefinitions\\${PACKAGE_NAME}.xml</Package>
  </Packages>
</Project>
`;
  writeTextFile(path.join(options.output, "project.xml"), projectDefinition);

  const metadata = {
    source: options.source,
    packageName: PACKAGE_NAME,
    cycle,
    counts,
    qmid: {
      level4Directory: "30 degrees longitude x 22.5 degrees latitude",
      level7File: "3.75 degrees longitude x 2.8125 degrees latitude",
      filenameSuffix: "0",
    },
    filters: {
      include: options.airportFilter ? [...options.airportFilter] : [],
      exclude: [...options.airportExclusions],
    },
  };
  writeTextFile(
    path.join(options.output, "cycle.json"),
    JSON.stringify(metadata, null, 2),
  );
  writeTextFile(
    path.join(options.output, "README.txt"),
    [
      `${PACKAGE_TITLE} - AIRAC ${cycle.cycle}`,
      "",
      "Generated from the user-provided DFDv2 SQLite database.",
      "Use the official MSFS 2024 SDK fspackagetool.exe to compile",
      `PackageDefinitions/${PACKAGE_NAME}.xml.`,
      "Install the compiled package in Community2024.",
      "",
      "This package is for personal simulator use. The source navigation",
      "data remains subject to the provider's license.",
      "",
    ].join("\n"),
  );

  db.close();
  console.log(JSON.stringify(metadata, null, 2));
}

main();
