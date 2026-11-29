import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(__dirname, "..");
const mobileRoot = path.resolve(desktopRoot, "..", "OtzarSefarimMobile");

const desktopDictPath = path.join(desktopRoot, "shared", "strings", "dictionary.ts");
const mobileDictPath = path.join(mobileRoot, "shared", "strings", "dictionary.ts");

if (!fs.existsSync(desktopDictPath)) {
  console.error("[check-strings-parity] Missing desktop dictionary:", desktopDictPath);
  process.exit(1);
}

if (!fs.existsSync(mobileDictPath)) {
  console.log("[check-strings-parity] Sibling mobile repo not present (e.g. cloud CI); skipping parity check.");
  process.exit(0);
}

function parseObjectLiteral(src) {
  let i = 0;
  const len = src.length;
  const skipWsAndComments = () => {
    while (i < len) {
      const ch = src[i];
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
        i++;
      } else if (ch === "/" && src[i + 1] === "/") {
        i += 2;
        while (i < len && src[i] !== "\n") i++;
      } else if (ch === "/" && src[i + 1] === "*") {
        i += 2;
        while (i < len && !(src[i] === "*" && src[i + 1] === "/")) i++;
        i += 2;
      } else {
        break;
      }
    }
  };
  const parseString = () => {
    const quote = src[i++];
    let out = "";
    while (i < len) {
      const ch = src[i++];
      if (ch === quote) return out;
      if (ch === "\\") {
        const esc = src[i++];
        if (esc === "n") out += "\n";
        else if (esc === "r") out += "\r";
        else if (esc === "t") out += "\t";
        else if (esc === "u" && src[i] === "{") {
          const endBrace = src.indexOf("}", i + 1);
          out += String.fromCodePoint(Number.parseInt(src.slice(i + 1, endBrace), 16));
          i = endBrace + 1;
        } else if (esc === "u") {
          out += String.fromCharCode(Number.parseInt(src.slice(i, i + 4), 16));
          i += 4;
        } else {
          out += esc;
        }
      } else {
        out += ch;
      }
    }
    throw new Error("Unterminated string literal in dictionary");
  };
  const parseKey = () => {
    skipWsAndComments();
    if (src[i] === '"' || src[i] === "'" || src[i] === "`") return parseString();
    const start = i;
    while (i < len && /[A-Za-z0-9_$]/.test(src[i])) i++;
    if (i === start) throw new Error("Expected object key at offset " + i);
    return src.slice(start, i);
  };
  const parseValue = () => {
    skipWsAndComments();
    const ch = src[i];
    if (ch === "{") return parseObject();
    if (ch === '"' || ch === "'" || ch === "`") return parseString();
    throw new Error("Unexpected value token at offset " + i);
  };
  const parseObject = () => {
    skipWsAndComments();
    if (src[i] !== "{") throw new Error("Expected '{' at offset " + i);
    i++;
    const obj = {};
    while (i < len) {
      skipWsAndComments();
      if (src[i] === "}") {
        i++;
        return obj;
      }
      const key = parseKey();
      skipWsAndComments();
      if (src[i] !== ":") throw new Error("Expected ':' after key " + key);
      i++;
      obj[key] = parseValue();
      skipWsAndComments();
      if (src[i] === ",") i++;
    }
    throw new Error("Unterminated object literal");
  };
  return parseObject();
}

function extractFlatEntries(filePath) {
  const src = fs.readFileSync(filePath, "utf8");
  const startMarker = "export const DEFAULT_STRINGS = {";
  const endMarker = "} as const;";
  const startIdx = src.indexOf(startMarker);
  const endIdx = src.indexOf(endMarker, startIdx);
  if (startIdx === -1 || endIdx === -1) {
    throw new Error(`Could not locate DEFAULT_STRINGS block in ${filePath}`);
  }
  const body = src.slice(startIdx + "export const DEFAULT_STRINGS = ".length, endIdx + 1);
  const obj = parseObjectLiteral(body);
  const flat = {};
  const walk = (node, prefix = "") => {
    for (const [k, v] of Object.entries(node)) {
      const fullKey = prefix ? `${prefix}.${k}` : k;
      if (typeof v === "string") {
        flat[fullKey] = v;
      } else if (v && typeof v === "object" && !Array.isArray(v)) {
        walk(v, fullKey);
      }
    }
  };
  walk(obj);
  return flat;
}

function getPlaceholders(str) {
  return Array.from(new Set([...str.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]))).sort((a, b) => a.localeCompare(b));
}

const desktopMap = extractFlatEntries(desktopDictPath);
const mobileMap = extractFlatEntries(mobileDictPath);

const desktopKeys = new Set(Object.keys(desktopMap));
const mobileKeys = new Set(Object.keys(mobileMap));

const missingInMobile = [...desktopKeys].filter((k) => !mobileKeys.has(k));
const missingInDesktop = [...mobileKeys].filter((k) => !desktopKeys.has(k));
const paramMismatches = [];

for (const key of desktopKeys) {
  if (!mobileKeys.has(key)) continue;
  const dp = getPlaceholders(desktopMap[key]).join(",");
  const mp = getPlaceholders(mobileMap[key]).join(",");
  if (dp !== mp) {
    paramMismatches.push({ key, desktop: dp, mobile: mp });
  }
}

if (missingInMobile.length || missingInDesktop.length || paramMismatches.length) {
  console.error("[check-strings-parity] Parity mismatch detected:");
  if (missingInMobile.length) console.error("  Missing in Mobile:", missingInMobile);
  if (missingInDesktop.length) console.error("  Missing in Desktop:", missingInDesktop);
  if (paramMismatches.length) console.error("  Placeholder mismatches:", paramMismatches);
  process.exit(1);
}

console.log(
  `[check-strings-parity] OK — ${desktopKeys.size} keys & placeholders match 100% between Desktop and Mobile.`
);