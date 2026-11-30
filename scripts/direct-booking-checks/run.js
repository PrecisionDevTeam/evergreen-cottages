// Runs the direct-booking checks (pricing, house rules, reservation + capture).
// Usage: npm run check:booking   (compiles src/lib to .checks first)
const { execFileSync } = require("child_process");
const path = require("path");
for (const name of ["check", "flow", "fulfill"]) {
  execFileSync(process.execPath, [path.join(__dirname, `${name}.js`)], { stdio: ["ignore", "inherit", "ignore"] });
}
console.log("direct booking checks: all passed");
