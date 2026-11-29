const fs = require("node:fs");
const path = require("node:path");

const packageDir = path.resolve(process.argv[2]);
const packageOrderHint = process.argv[3] || "CUSTOM_NAVDATA";
if (!fs.existsSync(packageDir)) {
  throw new Error(`Package directory does not exist: ${packageDir}`);
}

function listFiles(root, baseRoot = root) {
  const files = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFiles(fullPath, baseRoot));
    } else if (entry.isFile() && entry.name !== "layout.json") {
      const stat = fs.statSync(fullPath);
      files.push({
        path: path.relative(baseRoot, fullPath).replaceAll("\\", "/"),
        size: stat.size,
        date: BigInt(
          Math.floor((stat.mtimeMs + 11644473600000) * 10000),
        ).toString(),
      });
    }
  }
  return files;
}

const layoutPath = path.join(packageDir, "layout.json");
const manifestPath = path.join(packageDir, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

function writeIfChanged(filePath, text) {
  if (fs.existsSync(filePath) && fs.readFileSync(filePath, "utf8") === text) {
    return false;
  }
  fs.writeFileSync(filePath, text, "utf8");
  return true;
}

function writeLayout() {
  const content = listFiles(packageDir).sort((a, b) =>
    a.path.localeCompare(b.path),
  );
  writeIfChanged(layoutPath, `${JSON.stringify({ content }, null, 2)}\n`);
  return content;
}

function currentPackageSize() {
  const files = listFiles(packageDir);
  const layoutSize = fs.existsSync(layoutPath)
    ? fs.statSync(layoutPath).size
    : 0;
  return files.reduce((sum, entry) => sum + entry.size, layoutSize);
}

manifest.package_order_hint = packageOrderHint;
manifest.total_package_size = "0";

let content = [];
let converged = false;
for (let attempt = 0; attempt < 5; attempt += 1) {
  writeIfChanged(
    manifestPath,
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  content = writeLayout();

  const measuredSize = currentPackageSize();
  const nextSize = String(measuredSize);
  if (manifest.total_package_size === nextSize) {
    converged = true;
    break;
  }
  manifest.total_package_size = nextSize;
}

if (!converged) {
  throw new Error("Package metadata did not converge after five attempts");
}

const finalManifestText = fs.readFileSync(manifestPath, "utf8");
const finalManifest = JSON.parse(finalManifestText);
const layout = JSON.parse(fs.readFileSync(layoutPath, "utf8"));
if (finalManifest.package_order_hint !== packageOrderHint) {
  throw new Error(`Final manifest has the wrong package order hint: ${packageOrderHint}`);
}
if (Number(finalManifest.total_package_size) !== currentPackageSize()) {
  throw new Error("Final package size does not match files on disk");
}

const layoutPaths = new Set(layout.content.map((entry) => entry.path));
for (const requiredPath of ["manifest.json", "README-中文.md"]) {
  if (!layoutPaths.has(requiredPath)) {
    throw new Error(`layout.json is missing ${requiredPath}`);
  }
}
for (const entry of layout.content) {
  const fullPath = path.join(packageDir, ...entry.path.split("/"));
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).size !== entry.size) {
    throw new Error(`layout.json entry is stale: ${entry.path}`);
  }
}

const bglFiles = content.filter((entry) => entry.path.endsWith(".bgl"));
console.log(
  JSON.stringify(
    {
      packageDir,
      files: content.length + 1,
      bglFiles: bglFiles.length,
      bglBytes: bglFiles.reduce((sum, entry) => sum + entry.size, 0),
      layoutBytes: fs.statSync(layoutPath).size,
      totalBytes: Number(finalManifest.total_package_size),
      packageOrderHint: finalManifest.package_order_hint,
    },
    null,
    2,
  ),
);
