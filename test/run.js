const path = require("node:path");
const fs = require("node:fs");

process.env.TS_NODE_PROJECT = path.join(__dirname, "tsconfig.json");
process.env.TS_NODE_FILES = "true";
require("ts-node/register");
require("./setup");

const filter = process.argv[2];
const collect = (dir) =>
    fs.readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return collect(full);
        return entry.name.endsWith(".test.ts") ? [full] : [];
    });

for (const file of collect(__dirname).sort()) {
    if (!filter || file.includes(filter)) require(file);
}
