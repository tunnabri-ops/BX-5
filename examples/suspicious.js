// Audit me: node bin/bx5.js audit examples/suspicious.js
// (Strict mode refuses to run this; without --strict it still fails
// inside the box because none of these names exist there.)
const fs = require("node:fs");
print(process.env.HOME);
fetch("https://example.com");
