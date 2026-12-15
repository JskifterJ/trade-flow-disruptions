/* URL extraction for source strings on the agriculture page. A classic browser script (loaded before agri.js)
   that assigns globalThis.agriUrls; Node tests import it too. No DOM, no d3.
   A source string carries URLs inline ("Title: https://x/y: quote"), so a URL ends at whitespace, ';' or ',',
   loses trailing ':' '.' ',' ';' (sentence punctuation), and keeps ')' only when balanced by a '(' inside it
   (FAOSTAT's "..._All_Data_(Normalized).zip" is one URL; "(see https://x)" is not). */
(function () {
  function trim(u) {
    for (;;) {
      const v = u.replace(/[:.,;]+$/, '');
      if (v.endsWith(')') && (v.match(/\)/g) || []).length > (v.match(/\(/g) || []).length) { u = v.slice(0, -1); continue; }
      if (v === u) return u;
      u = v;
    }
  }
  // [{ url, start, end }] over the raw text
  function agriUrls(text) {
    const out = [];
    const re = /https?:\/\/[^\s;,]+/g;
    let m;
    while ((m = re.exec(String(text)))) {
      const url = trim(m[0]);
      out.push({ url, start: m.index, end: m.index + url.length });
    }
    return out;
  }
  globalThis.agriUrls = agriUrls;
})();
