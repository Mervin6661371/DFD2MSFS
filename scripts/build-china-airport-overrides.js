const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const toolkitRoot = path.resolve(__dirname, "..");
const args = process.argv.slice(2);
const donorPackageRoot = path.resolve(
  args[0] ||
    path.join(toolkitRoot, "output", "dfdv2-msfs2024"),
);
const donorRoot =
  path.basename(donorPackageRoot).toLowerCase() === "scenery"
    ? donorPackageRoot
    : path.join(donorPackageRoot, "scenery");
const outputPackage = path.resolve(
  args[1] ||
    path.join(toolkitRoot, "output", "zz-dfdv2-china-airport-overrides"),
);
const reportPath = path.resolve(
  args[2] ||
    path.join(toolkitRoot, "output", "build-report-china-airport-overrides.json"),
);
const configuredRoots = process.env.DFDV2_COMMUNITY_ROOTS
  ? JSON.parse(process.env.DFDV2_COMMUNITY_ROOTS)
  : [];
const communityRoots = Array.isArray(configuredRoots)
  ? configuredRoots
  : [configuredRoots];
const chinaPrefixes = /^(ZB|ZG|ZH|ZJ|ZL|ZP|ZS|ZU|ZW|ZY)/;
const ignoredPackages = new Set([
  "dfdv2-msfs2024",
  "dfdv2-zbaa-procedures",
  "zz-dfdv2-china-airport-overrides",
]);
const knownAliasWithoutDfdAirport = new Set([
  "ZSUU",
  "ZGPT",
  "ZJ01",
  "ZGZX",
  "ZGFS",
  "ZSQD1",
  "ZYTN1",
  "ZGG0",
  "ZPP2",
]);

function detectAiracCycle() {
  try {
    const manifestPath = path.join(donorPackageRoot, "manifest.json");
    if (fs.existsSync(manifestPath)) {
      const donorManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      const match = /AIRAC\s+(\d{4})/i.exec(String(donorManifest.title || ""));
      if (match) return match[1];
    }
  } catch {}
  return "CURRENT";
}
const airacCycle = detectAiracCycle();

function detectGameVersions() {
  try {
    const manifestPath = path.join(donorPackageRoot, "manifest.json");
    if (fs.existsSync(manifestPath)) {
      const donorManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      return {
        minGame: donorManifest.minimum_game_version || "1.9.24",
        minCompat: donorManifest.minimum_compatibility_version || "9.21.0.251",
      };
    }
  } catch {}
  return { minGame: "1.9.24", minCompat: "9.21.0.251" };
}
const gameVersions = detectGameVersions();
function u16(buffer, offset) {
  return buffer.readUInt16LE(offset);
}

function u32(buffer, offset) {
  return buffer.readUInt32LE(offset);
}

function icao(rawCode, shift) {
  let value = rawCode >>> shift;
  const chars = [];
  while (value > 0) {
    const remainder = value % 38;
    value = Math.floor(value / 38);
    chars.push(
      remainder === 0
        ? " "
        : String.fromCharCode(
            remainder >= 2 && remainder <= 11
              ? remainder + 46
              : remainder + 53,
          ),
    );
  }
  return chars.reverse().join("");
}

function readExact(fd, length, position) {
  const buffer = Buffer.alloc(length);
  let total = 0;
  while (total < length) {
    const bytes = fs.readSync(fd, buffer, total, length - total, position + total);
    if (bytes === 0) break;
    total += bytes;
  }
  return buffer.subarray(0, total);
}

function readHeader(fd, size) {
  const header = readExact(fd, 0x38, 0);
  if (header.length < 0x38 || u32(header, 0) !== 0x19920201) return null;
  const sectionCount = u32(header, 0x14);
  if (!sectionCount || sectionCount > 1000) return null;
  const table = readExact(fd, sectionCount * 20, 0x38);
  const sections = [];
  for (let index = 0; index < sectionCount; index += 1) {
    const offset = index * 20;
    sections.push({
      type: u32(table, offset),
      flags: u32(table, offset + 4),
      chunkCount: u32(table, offset + 8),
      directoryOffset: u32(table, offset + 12),
      stride: ((u32(table, offset + 4) & 0x10000) | 0x40000) >> 14,
    });
  }
  return { size, header, sectionCount, table, sections };
}

function readChunkRegistry(fd, header, section) {
  const directory = readExact(
    fd,
    section.chunkCount * section.stride,
    section.directoryOffset,
  );
  const chunks = [];
  for (let index = 0; index < section.chunkCount; index += 1) {
    const offset = index * section.stride + section.stride - 16;
    chunks.push({
      id: u32(directory, offset),
      recordCount: u32(directory, offset + 4),
      dataOffset: u32(directory, offset + 8),
      size: u32(directory, offset + 12),
    });
  }
  return chunks;
}

function findAirportInFile(filePath, targetIdent) {
  const fd = fs.openSync(filePath, "r");
  try {
    const size = fs.fstatSync(fd).size;
    const header = readHeader(fd, size);
    if (!header) return null;
    const airportSection = header.sections.find((section) => section.type === 3);
    if (!airportSection) return null;
    for (const chunk of readChunkRegistry(fd, header, airportSection)) {
      const data = readExact(fd, chunk.size, chunk.dataOffset);
      let position = 0;
      while (position + 6 <= data.length) {
        const type = u16(data, position);
        const recordSize = u32(data, position + 2);
        if (
          (type !== 0x0113 && type !== 0x0056) ||
          recordSize < 68 ||
          position + recordSize > data.length
        ) {
          break;
        }
        const record = data.subarray(position, position + recordSize);
        const ident =
          type === 0x0113
            ? icao(u32(record, 76), 6)
            : icao(u32(record, 40), 5);
        if (ident === targetIdent) {
          return {
            filePath,
            chunkId: chunk.id,
            recordType: type,
            recordOffset: position,
            recordSize,
          };
        }
        position += recordSize;
      }
    }
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

function listAirportsInFile(filePath) {
  const found = new Set();
  const fd = fs.openSync(filePath, "r");
  try {
    const header = readHeader(fd, fs.fstatSync(fd).size);
    if (!header) return found;
    const airportSection = header.sections.find((section) => section.type === 3);
    if (!airportSection) return found;
    for (const chunk of readChunkRegistry(fd, header, airportSection)) {
      const data = readExact(fd, chunk.size, chunk.dataOffset);
      let position = 0;
      while (position + 6 <= data.length) {
        const type = u16(data, position);
        const recordSize = u32(data, position + 2);
        if (
          (type !== 0x0113 && type !== 0x0056) ||
          recordSize < 68 ||
          position + recordSize > data.length
        ) {
          break;
        }
        const record = data.subarray(position, position + recordSize);
        const ident =
          type === 0x0113
            ? icao(u32(record, 76), 6)
            : icao(u32(record, 40), 5);
        if (ident) found.add(ident);
        position += recordSize;
      }
    }
    return found;
  } finally {
    fs.closeSync(fd);
  }
}

function listFilesRecursive(root, extension) {
  const result = [];
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch (error) {
    if (["EACCES", "EPERM", "ENOENT"].includes(error.code)) {
      return result;
    }
    throw error;
  }
  for (const entry of entries) {
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      result.push(...listFilesRecursive(fullPath, extension));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(extension)) {
      result.push(fullPath);
    }
  }
  return result;
}

function parseFullSections(buffer) {
  const count = u32(buffer, 0x14);
  const sections = [];
  for (let index = 0; index < count; index += 1) {
    const tableOffset = 0x38 + index * 20;
    const type = u32(buffer, tableOffset);
    const flags = u32(buffer, tableOffset + 4);
    const chunkCount = u32(buffer, tableOffset + 8);
    const directoryOffset = u32(buffer, tableOffset + 12);
    const stride = ((flags & 0x10000) | 0x40000) >> 14;
    const chunks = [];
    for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex += 1) {
      const registryOffset =
        directoryOffset + chunkIndex * stride + stride - 16;
      const dataOffset = u32(buffer, registryOffset + 8);
      const size = u32(buffer, registryOffset + 12);
      chunks.push({
        id: u32(buffer, registryOffset),
        recordCount: u32(buffer, registryOffset + 4),
        data: buffer.subarray(dataOffset, dataOffset + size),
      });
    }
    sections.push({ type, flags, chunks });
  }
  return sections;
}

function findAirportInBuffer(buffer, sections, targetIdent) {
  const airportSection = sections.find((section) => section.type === 3);
  if (!airportSection) return null;
  for (const chunk of airportSection.chunks) {
    let position = 0;
    while (position + 6 <= chunk.data.length) {
      const type = u16(chunk.data, position);
      const size = u32(chunk.data, position + 2);
      if (
        (type !== 0x0113 && type !== 0x0056) ||
        size < 68 ||
        position + size > chunk.data.length
      ) {
        break;
      }
      const record = chunk.data.subarray(position, position + size);
      const ident =
        type === 0x0113 ? icao(u32(record, 76), 6) : icao(u32(record, 40), 5);
      if (ident === targetIdent) {
        return { airportSection, chunk, position, record, type };
      }
      position += size;
    }
  }
  return null;
}

function parseChildren(record) {
  const children = [];
  let position = u16(record, 0) === 0x0113 ? 0x5c : 0x44;
  while (position + 6 <= record.length) {
    const type = u16(record, position);
    const size = u32(record, position + 2);
    if (size < 6 || position + size > record.length) break;
    children.push({ type, data: record.subarray(position, position + size) });
    position += size;
  }
  if (position !== record.length) {
    throw new Error(`Airport child chain ended at ${position}/${record.length}`);
  }
  return children;
}

function rebuildBgl(headerBuffer, sections) {
  const headerLength = 0x38 + sections.length * 20;
  let directoryOffset = headerLength;
  for (const section of sections) {
    section.outputDirectoryOffset = directoryOffset;
    section.outputDirectorySize = section.chunks.length * 16;
    directoryOffset += section.outputDirectorySize;
  }
  let dataOffset = directoryOffset;
  for (const section of sections) {
    for (const chunk of section.chunks) {
      chunk.outputOffset = dataOffset;
      dataOffset += chunk.data.length;
    }
  }
  const output = Buffer.alloc(dataOffset);
  headerBuffer.copy(output, 0, 0, 0x38);
  output.writeUInt32LE(sections.length, 0x14);
  for (let index = 0; index < sections.length; index += 1) {
    const section = sections[index];
    const tableOffset = 0x38 + index * 20;
    output.writeUInt32LE(section.type, tableOffset);
    output.writeUInt32LE(section.flags, tableOffset + 4);
    output.writeUInt32LE(section.chunks.length, tableOffset + 8);
    output.writeUInt32LE(section.outputDirectoryOffset, tableOffset + 12);
    output.writeUInt32LE(section.outputDirectorySize, tableOffset + 16);
    for (let chunkIndex = 0; chunkIndex < section.chunks.length; chunkIndex += 1) {
      const chunk = section.chunks[chunkIndex];
      const registryOffset = section.outputDirectoryOffset + chunkIndex * 16;
      output.writeUInt32LE(chunk.id, registryOffset);
      output.writeUInt32LE(chunk.recordCount, registryOffset + 4);
      output.writeUInt32LE(chunk.outputOffset, registryOffset + 8);
      output.writeUInt32LE(chunk.data.length, registryOffset + 12);
      chunk.data.copy(output, chunk.outputOffset);
    }
  }
  return output;
}

function mergeAirport(basePath, donorPath, targetIdent) {
  const base = fs.readFileSync(basePath);
  const donor = fs.readFileSync(donorPath);
  const baseSections = parseFullSections(base);
  const donorSections = parseFullSections(donor);
  const baseTarget = findAirportInBuffer(base, baseSections, targetIdent);
  const donorTarget = findAirportInBuffer(donor, donorSections, targetIdent);
  if (!baseTarget || !donorTarget) {
    throw new Error(`Missing target record for ${targetIdent}`);
  }

  const procedureTypes = new Set([0x42, 0x48, 0x111]);
  const removedTypes = new Set([0x42, 0x48, 0xfa, 0x111]);
  const baseChildren = parseChildren(baseTarget.record).filter(
    (child) => !removedTypes.has(child.type),
  );
  const procedureChildren = parseChildren(donorTarget.record).filter((child) =>
    procedureTypes.has(child.type),
  );
  const headerLength = baseTarget.type === 0x0113 ? 0x5c : 0x44;
  const size =
    headerLength +
    baseChildren.reduce((sum, child) => sum + child.data.length, 0) +
    procedureChildren.reduce((sum, child) => sum + child.data.length, 0);
  const mergedRecord = Buffer.alloc(size);
  baseTarget.record.copy(mergedRecord, 0, 0, headerLength);
  mergedRecord.writeUInt32LE(size, 2);
  let writeOffset = headerLength;
  for (const child of baseChildren) {
    child.data.copy(mergedRecord, writeOffset);
    writeOffset += child.data.length;
  }
  for (const child of procedureChildren) {
    child.data.copy(mergedRecord, writeOffset);
    writeOffset += child.data.length;
  }

  const approachCount = procedureChildren.filter(
    (child) => child.type === 0x111,
  ).length;
  mergedRecord[9] = Math.min(255, mergedRecord[9] + approachCount);

  const chunkDataSize =
    baseTarget.chunk.data.length -
    baseTarget.record.length +
    mergedRecord.length;
  const chunkData = Buffer.alloc(chunkDataSize);
  baseTarget.chunk.data.copy(chunkData, 0, 0, baseTarget.position);
  mergedRecord.copy(chunkData, baseTarget.position);
  baseTarget.chunk.data.copy(
    chunkData,
    baseTarget.position + mergedRecord.length,
    baseTarget.position + baseTarget.record.length,
  );
  baseTarget.chunk.data = chunkData;

  const donorSectionTypes = new Set([0x22, 0x32, 0x34]);
  const extraSections = donorSections.filter((section) =>
    donorSectionTypes.has(section.type),
  );
  const output = rebuildBgl(base, [...baseSections, ...extraSections]);
  return {
    output,
    sid: procedureChildren.filter((child) => child.type === 0x42).length,
    star: procedureChildren.filter((child) => child.type === 0x48).length,
    iap: approachCount,
    baseRecordBytes: baseTarget.record.length,
    mergedRecordBytes: mergedRecord.length,
  };
}

function makeLayout(root) {
  const content = [];
  for (const file of listFilesRecursive(root, "")) {
    const relative = path.relative(root, file).replaceAll("\\", "/");
    if (relative === "layout.json" || relative === "manifest.json") continue;
    const stat = fs.statSync(file);
    content.push({
      path: relative,
      size: stat.size,
      date: BigInt(Math.floor((stat.mtimeMs + 11644473600000) * 10000)).toString(),
    });
  }
  content.sort((a, b) => a.path.localeCompare(b.path));
  fs.writeFileSync(
    path.join(root, "layout.json"),
    `${JSON.stringify({ content }, null, 2)}\n`,
  );
}

function hashText(value) {
  return crypto.createHash("sha1").update(value).digest("hex").slice(0, 10);
}

if (!fs.existsSync(donorRoot)) {
  throw new Error(`Donor scenery directory does not exist: ${donorRoot}`);
}

const donorFiles = listFilesRecursive(donorRoot, ".bgl");
const donorFileIdents = new Map();
const dbAirports = new Set();
for (const file of donorFiles) {
  const idents = listAirportsInFile(file);
  donorFileIdents.set(file, idents);
  for (const ident of idents) {
    if (chinaPrefixes.test(ident)) dbAirports.add(ident);
  }
}
if (dbAirports.size === 0) {
  throw new Error("No Chinese airport records were found in the donor package.");
}

const relationships = new Map();
for (const root of communityRoots) {
  if (!fs.existsSync(root)) continue;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || ignoredPackages.has(entry.name)) continue;
    const packagePath = path.join(root, entry.name);
    for (const bglFile of listFilesRecursive(packagePath, ".bgl")) {
      const idents = listAirportsInFile(bglFile);
      if (
        process.env.DFDV2_DEBUG === "1" &&
        /wfscenerystudio-airport-zbaa/i.test(entry.name)
      ) {
        console.error(`DEBUG ${bglFile}: ${[...idents].join(",")}`);
      }
      for (const ident of idents) {
        if (!chinaPrefixes.test(ident)) continue;
        const key = `${packagePath}\0${ident}`;
        if (!relationships.has(key)) {
          relationships.set(key, {
            root,
            packageName: entry.name,
            packagePath,
            airport: ident,
          });
        }
      }
    }
  }
}

const donorIndex = new Map();
const neededAirports = new Set([...relationships.values()].map((r) => r.airport));
for (const [file, idents] of donorFileIdents) {
  if (donorIndex.size === neededAirports.size) break;
  for (const ident of idents) {
    if (neededAirports.has(ident) && !donorIndex.has(ident)) {
      donorIndex.set(ident, file);
    }
  }
}

fs.rmSync(outputPackage, { recursive: true, force: true });
fs.mkdirSync(path.join(outputPackage, "scenery"), { recursive: true });
fs.mkdirSync(
  path.join(outputPackage, "ContentInfo", "zz-dfdv2-china-airport-overrides"),
  { recursive: true },
);

const results = [];
const failures = [];
const skipped = [];
for (const relation of relationships.values()) {
  const donor = donorIndex.get(relation.airport);
  if (!donor) {
    const target = knownAliasWithoutDfdAirport.has(relation.airport)
      ? skipped
      : failures;
    target.push({ ...relation, reason: "No matching airport in DFDv2 data" });
    continue;
  }
  const bglFiles = listFilesRecursive(relation.packagePath, ".bgl");
  let base = null;
  let baseSize = -1;
  for (const file of bglFiles) {
    const match = findAirportInFile(file, relation.airport);
    if (match) {
      const size = fs.statSync(file).size;
      if (size > baseSize) {
        base = file;
        baseSize = size;
      }
    }
  }
  if (!base) {
    failures.push({ ...relation, reason: "No add-on airport BGL" });
    continue;
  }
  try {
    const merged = mergeAirport(base, donor, relation.airport);
    const outputName = `${relation.airport}-${hashText(relation.packagePath)}.bgl`;
    fs.writeFileSync(path.join(outputPackage, "scenery", outputName), merged.output);
    results.push({
      ...relation,
      donorBgl: donor,
      baseBgl: base,
      outputBgl: outputName,
      sid: merged.sid,
      star: merged.star,
      iap: merged.iap,
      outputBytes: merged.output.length,
    });
  } catch (error) {
    failures.push({ ...relation, reason: error.message });
  }
}

const uniqueAirports = [...new Set(results.map((result) => result.airport))].sort();
const contentHistory = {
  "package-name": "zz-dfdv2-china-airport-overrides",
  items: uniqueAirports.map((ident) => ({
    type: "Airport",
    content: ident,
    revision: 1,
  })),
};
fs.writeFileSync(
  path.join(
    outputPackage,
    "ContentInfo",
    "zz-dfdv2-china-airport-overrides",
    "ContentHistory.json",
  ),
  `${JSON.stringify(contentHistory, null, 2)}\n`,
);

fs.writeFileSync(
  path.join(outputPackage, "README-中文.md"),
  [
    "# DFDv2 China Airport Scenery Compatibility Overrides",
    "",
    "This package preserves the original add-on airport facilities and ground data while",
    `adding DFDv2 AIRAC ${airacCycle} SID, STAR and IAP records.`,
    "",
    "Original scenery packages are not modified.",
    "",
  ].join("\n"),
);

const manifest = {
  dependencies: ["dfdv2-msfs2024"],
  content_type: "SCENERY",
  title: `DFDv2 China Airport Scenery Compatibility Overrides - AIRAC ${airacCycle}`,
  manufacturer: "DFDv2 conversion",
  creator: "DFDv2 to MSFS converter",
  package_version: "1.0.0",
  minimum_game_version: gameVersions.minGame,
  minimum_compatibility_version: gameVersions.minCompat,
  export_type: "Community",
  builder: "Microsoft Flight Simulator 2024",
  package_order_hint: "CUSTOM_AIRPORT_PATCH",
  release_notes: {
    neutral: {
      LastUpdate: "Merged DFDv2 terminal procedures into copies of add-on airport facility data.",
      OlderHistory: "",
    },
  },
  total_package_size: "0",
};
fs.writeFileSync(
  path.join(outputPackage, "manifest.json"),
  `${JSON.stringify(manifest, null, 2)}\n`,
);

makeLayout(outputPackage);
const allFiles = listFilesRecursive(outputPackage, "");
manifest.total_package_size = String(
  allFiles.reduce((sum, file) => sum + fs.statSync(file).size, 0),
);
fs.writeFileSync(
  path.join(outputPackage, "manifest.json"),
  `${JSON.stringify(manifest, null, 2)}\n`,
);

const report = {
  generatedAt: new Date().toISOString(),
  airac: airacCycle,
  package: outputPackage,
  packageOrderHint: manifest.package_order_hint,
  discoveredPackageAirportRows: relationships.size,
  processedRows: results.length,
  uniqueAirports: uniqueAirports.length,
  failures,
  skipped,
  results,
};
fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(
  JSON.stringify(
    {
      package: outputPackage,
      relationships: relationships.size,
      processed: results.length,
      uniqueAirports: uniqueAirports.length,
      failures: failures.length,
      skipped: skipped.length,
      bglFiles: results.length,
      totalBytes: manifest.total_package_size,
      reportPath,
    },
    null,
    2,
  ),
);
