// Turns whatever was typed into a URL. Shared by the UI (script tag) and the tests (require).
function toUrl(text, searchUrl) {
  const s = text.trim();
  if (!s) return null;
  if (/^(https?|file):\/\/\S/i.test(s)) return s;
  if (/^[a-z]:[\\/]/i.test(s)) return 'file:///' + encodeURI(s.replace(/\\/g, '/')).replace(/#/g, '%23').replace(/\?/g, '%3F');
  const host = /^([^\s/?#:@]+|\[[0-9a-f:]+\])(:\d{1,5})?([/?#]\S*)?$/i.exec(s);
  if (host) {
    const name = host[1];
    const local = /^(localhost|.+\.localhost|\[.+\])$/i.test(name) || /^(\d{1,3}\.){3}\d{1,3}$/.test(name);
    const domain = /^([\p{L}\p{N}_-]+\.)+(\p{L}{2,}|xn--[a-z0-9-]+)\.?$/iu.test(name);
    if (local) return 'http://' + s;
    if (domain || (host[2] && /^[a-z][\w-]*$/i.test(name))) return (domain ? 'https://' : 'http://') + s;
  }
  return searchUrl.replace('%s', encodeURIComponent(s.replace(/^\?\s*/, '')));
}
if (typeof module !== 'undefined') module.exports = { toUrl };
