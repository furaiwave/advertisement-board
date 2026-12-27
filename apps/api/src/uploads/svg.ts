/*
 * Checks on uploaded SVGs. They are shown as images and served sandboxed, so scripts could not
 * run anyway; the real danger is a small file that asks every visitor's browser for endless work.
 */

/**
 * SVG features a logo never needs and an attacker loves: script, embedded HTML, event handlers,
 * javascript: links, entity declarations (the "billion laughs" memory bomb), and links changed by
 * an animation, which would hide what they point to.
 */
const ACTIVE =
  /<(?:[\w.-]+:)?(?:script|foreignObject|iframe|embed|object)[\s>/]|<!ENTITY|\son[a-z]+\s*=|javascript:|<\?xml-stylesheet|attributeName\s*=\s*["']\s*(?:[\w.-]+:)?href/i;

/** Larger SVGs are not logos, and take too long to check. */
export const SVG_MAX_BYTES = 2 * 1024 * 1024;
/** Elements an SVG may draw once every <use> and pattern is followed. Real logos stay far below. */
const MAX_DRAWN = 100_000;
/** What a data: link may hold: pictures (checked one by one) and fonts. */
const EMBEDDABLE =
  /^\s*(?:image\/(?!svg)|font\/|application\/(?:x-)?font)[^,]*;\s*base64\s*$/i;

/** `&#106;` and `&#x6a;` written out, so an encoded "javascript:" is seen for what it is. */
const decodeCharRefs = (s: string): string =>
  s.replace(/&#(?:x([0-9a-f]+)|(\d+));/gi, (_, hex: string, dec: string) => {
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });

/** The markup without comments, CDATA and processing instructions, where tags mean nothing. */
function withoutText(svg: string): string {
  let out = '';
  let from = 0;
  const opener = /<!--|<!\[CDATA\[|<\?/g;
  for (let m = opener.exec(svg); m; m = opener.exec(svg)) {
    out += svg.slice(from, m.index);
    const end = m[0] === '<!--' ? '-->' : m[0] === '<?' ? '?>' : ']]>';
    const at = svg.indexOf(end, opener.lastIndex);
    if (at < 0) return out;
    from = opener.lastIndex = at + end.length;
  }
  return out + svg.slice(from);
}

const URL_REF = /url\(\s*["']?\s*#([^"')\s]+)/gi;
const LINK_REF = /(?:href\s*=\s*["']\s*|url\(\s*["']?\s*)#([^"')\s]+)/gi;
const refsIn = (text: string, ref: RegExp): string[] =>
  Array.from(text.matchAll(ref), (m) => m[1]);

/**
 * What stylesheet rules point at, by the class (".x"), id ("#x") or tag they mention; "*" for
 * rules that could match anything. Null if the CSS hides its words behind escapes.
 */
function styleRefs(svg: string): Map<string, string[]> | null {
  const rules = new Map<string, string[]>();
  const start = svg.search(/<(?:[\w.-]+:)?style[\s>]/i);
  if (start < 0) return rules;
  for (const piece of svg.slice(start).split('}')) {
    const open = piece.lastIndexOf('{');
    if (open < 0) continue;
    const body = piece.slice(open + 1);
    if (/\\[0-9a-f]/i.test(body)) return null;
    const refs = refsIn(body, URL_REF);
    if (refs.length === 0) continue;
    const selector = piece.slice(piece.lastIndexOf('{', open - 1) + 1, open);
    const names = selector.toLowerCase().match(/[.#]?[\w-]+/g) ?? [];
    const anything = names.length === 0 || /[*[:\\]/.test(selector);
    for (const name of new Set(anything ? ['*', ...names] : names)) {
      const known = rules.get(name);
      if (known) known.push(...refs);
      else rules.set(name, [...refs]);
    }
  }
  return rules;
}

/** How many elements the SVG really draws: a few nested <use> tags can ask for billions. */
function drawn(svg: string): number {
  interface Node {
    children: Node[];
    refs: string[];
    drawn: number | null;
  }
  const node = (refs: string[] = []): Node => ({
    children: [],
    refs,
    drawn: null,
  });
  const styles = styleRefs(svg);
  if (!styles) return Infinity;
  const root = node();
  const stack = [root];
  const byId = new Map<string, Node>();
  let links = 0;
  let elements = 0;
  // Every piece stops at the next "<", so a hostile file can't make this scan slow.
  const tags = /<(\/?)([a-z][\w:.-]*)((?:"[^"<]*"|'[^'<]*'|[^"'<>])*)>/gi;
  for (const [, close, tag, attrs] of withoutText(svg).matchAll(tags)) {
    if (close) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    if (++elements > MAX_DRAWN) return Infinity;
    // Attributes are CSS too: escapes there hide a url(). Editors' own (inkscape:…) are not.
    const own = attrs.includes('\\')
      ? attrs.replace(/[\w.-]+:[\w.-]+\s*=\s*(?:"[^"]*"|'[^']*')/g, '')
      : '';
    if (/\\[0-9a-f]/i.test(own)) return Infinity;

    const refs = refsIn(attrs, LINK_REF);
    const id = /\sid\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
    if (styles.size > 0) {
      const classes = /\sclass\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1] ?? '';
      const names = classes.split(/\s+/).map((c) => `.${c}`);
      for (const name of ['*', tag.split(':').at(-1)!, `#${id}`, ...names])
        for (const ref of styles.get(name.toLowerCase()) ?? []) {
          refs.push(ref);
          if (refs.length > MAX_DRAWN) return Infinity;
        }
    }
    links += refs.length;
    if (links > MAX_DRAWN) return Infinity;

    const n = node(refs);
    stack.at(-1)!.children.push(n);
    if (id && !byId.has(id)) byId.set(id, n);
    if (!attrs.endsWith('/')) stack.push(n);
    if (stack.length > 200) return Infinity; // no logo nests this deep
  }
  const count = (n: Node, depth: number): number => {
    if (n.drawn !== null) return n.drawn;
    if (depth > 1000) return Infinity;
    n.drawn = 0; // a reference back to itself draws nothing
    let total = 1;
    for (const c of n.children) total += count(c, depth + 1);
    for (const r of n.refs) {
      const target = byId.get(r);
      if (target) total += count(target, depth + 1);
    }
    return (n.drawn = total);
  };
  return count(root, 0);
}

/** The files embedded as data: links, or null if one is something a logo has no business holding. */
function embedded(svg: string): Buffer[] | null {
  const files: Buffer[] = [];
  const start = /(?<![\w-])data:/gi;
  for (let m = start.exec(svg); m; m = start.exec(svg)) {
    const head = /^[^,"'()<>]*/.exec(
      svg.slice(start.lastIndex, start.lastIndex + 200),
    )![0];
    const at = start.lastIndex + head.length;
    if (head.length === 200) return null;
    if (svg[at] !== ',') continue; // not a link, just the word
    if (!EMBEDDABLE.test(head)) return null;
    const body = /[^"'()<>]*/y;
    body.lastIndex = at + 1;
    const data = body.exec(svg)![0];
    start.lastIndex = at + 1 + data.length;
    try {
      files.push(Buffer.from(decodeURIComponent(data), 'base64'));
    } catch {
      return null;
    }
  }
  return files;
}

/** Whether an SVG is safe to show. `pixels` answers an embedded picture's size, or null to refuse it. */
export function safeSvg(
  buf: Buffer,
  maxPixels: number,
  pixels: (file: Buffer) => number | null,
): boolean {
  if (buf.length > SVG_MAX_BYTES) return false;
  const svg = decodeCharRefs(buf.toString('utf8'));
  if (ACTIVE.test(svg) || drawn(svg) > MAX_DRAWN) return false;
  let total = 0;
  for (const file of embedded(svg) ?? [null]) {
    const size = file && pixels(file);
    if (size === null) return false;
    total += size;
  }
  return total <= maxPixels;
}
