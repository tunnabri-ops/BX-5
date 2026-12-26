// Run: node bin/bx5.js run examples/text-cleanup.js --input '{"titles":["Hello, World!","BX-5: A Box for AI Code","  Spaces   Everywhere  "]}'
output = input.titles.map((title) => ({
  title: title.trim().replace(/\s+/g, " "),
  slug: tools.slugify(title),
  words: tools.wordCount(title),
}));
