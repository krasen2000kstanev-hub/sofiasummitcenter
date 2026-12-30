// The example prices on the conference pages must match the price tables on /tseni/.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

test('the conference examples match the price list', () => {
  const prices = read('src/pages/tseni/index.html');
  const tags = [...prices.matchAll(/<t[dr] [^>]*>/g)].map((m) => m[0]);
  const get = (attr, ...needles) => Number(tags.find((t) => needles.every((n) => t.includes(n))).match(new RegExp(`${attr}="(\\d+)"`))[1]);
  const hall = (day, time, guests) => get('data-price', 'data-room="event-hall"', `data-day="${day}"`, `data-duration="${time}"`, `data-guests="${guests}"`);
  const extra = (name, time) => get(`data-price-${time}`, `data-extra="${name}"`);
  const parts = {
    conference: [hall('weekday', 'up8', 'large'), extra('video', 'up8'), extra('photo', 'up8')],
    networking: [hall('weekday', 'up4', 'small'), extra('photo', 'up4')],
    launch: [hall('weekend', 'up4', 'small'), extra('photobooth', 'up4')],
  };
  for (const file of ['src/pages/konferentsii-i-networking/index.html', 'src/pages/en/conferences-and-networking/index.html']) {
    const html = read(file);
    for (const [name, list] of Object.entries(parts)) {
      const card = html.match(new RegExp(`data-example="${name}">(.*?)</li>`))[1];
      const shown = [...card.matchAll(/(\d+) €|€(\d+)/g)].map((m) => Number(m[1] || m[2]));
      assert.deepStrictEqual(shown, list, `${file} ${name}`);
    }
  }
});
