const test = require('node:test');
const assert = require('node:assert');
const { toUrl } = require('../ui/url.js');

const S = 'https://s.test/?q=%s';
for (const [input, want] of [
  ['example.com', 'https://example.com'],
  ['  news.ycombinator.com/item?id=1 ', 'https://news.ycombinator.com/item?id=1'],
  ['http://example.com', 'http://example.com'],
  ['localhost:3000/a', 'http://localhost:3000/a'],
  ['192.168.1.1', 'http://192.168.1.1'],
  ['[::1]:8080', 'http://[::1]:8080'],
  ['münchen.de', 'https://münchen.de'],
  ['C:\\a b\\c#1.html', 'file:///C:/a%20b/c%231.html'],
  ['what is electron', 'https://s.test/?q=what%20is%20electron'],
  ['? example.com', 'https://s.test/?q=example.com'],
  ['3.14', 'https://s.test/?q=3.14'],
  ['me@example.com', 'https://s.test/?q=me%40example.com'],
  ['javascript:alert(1)', 'https://s.test/?q=javascript%3Aalert(1)'],
  ['a&b=c', 'https://s.test/?q=a%26b%3Dc'],
  ['   ', null]
]) test(JSON.stringify(input), () => assert.strictEqual(toUrl(input, S), want));
