import { listRules, markSeen } from './db.js';

/** Palabra clave comodín: la regla responde cualquier comentario de su post/video. */
export const WILDCARD = '*';
export const isWildcard = (rule) => String(rule.keywords || '').split(',').some((k) => k.trim() === WILDCARD);


export function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '') // quita tildes: CÁLCULO == calculo
    .trim();
}

const words = (text) => normalize(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const keywordsOf = (rule) => rule.keywords.split(',').map(words).filter(Boolean);

/** Distancia de edición ≤ 1 (una letra cambiada, sobrante o faltante). */
function oneTypo(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

const FUZZY_MAX_WORDS = 2;
const FUZZY_MIN_LEN = 3;

/** Tolerancia a tipeos ("Not" → nod): solo comentarios cortos y reglas atadas a ese mismo post. */
function fuzzyMatch(rule, tokens, mediaId) {
  if (!rule.media_id || !mediaId || tokens.length > FUZZY_MAX_WORDS) return false;
  return keywordsOf(rule).some((k) => !k.includes(' ') && k.length >= FUZZY_MIN_LEN
    && tokens.some((w) => w.length >= FUZZY_MIN_LEN && oneTypo(w, k)));
}

/**
 * Busca la primera regla activa de la plataforma cuya palabra clave aparezca en el texto
 * como palabra completa. Si la regla tiene media_id, solo aplica a ese post/video.
 * Si ninguna coincide exacto, acepta un error de tipeo en comentarios cortos del post de la regla.
 */
export function matchRule(platform, text, mediaId = '') {
  const clean = words(text);
  const candidates = listRules(platform).filter((rule) => rule.active
    && !(rule.media_id && mediaId && rule.media_id !== String(mediaId))
    && !(rule.media_id && !mediaId));
  const t = ` ${clean} `;
  const exact = clean && candidates.find((rule) => keywordsOf(rule).some((k) => t.includes(` ${k} `)));
  if (exact) return exact;
  // Comodín: cualquier comentario (incluso solo emojis), pero solo en el post/video de la regla.
  const any = mediaId && candidates.find((rule) => rule.media_id && isWildcard(rule));
  if (any) return any;
  if (!clean) return null;
  const tokens = clean.split(' ');
  return candidates.find((rule) => fuzzyMatch(rule, tokens, mediaId)) || null;
}

/**
 * Reglas comodín: una sola respuesta por persona y post (no contestar cada comentario suyo).
 * Las de palabra clave responden siempre: la persona la pidió de nuevo a propósito.
 */
export function firstReplyFor(platform, rule, mediaId, user) {
  if (!user || !isWildcard(rule)) return true;
  return markSeen(platform, `reply_user:${rule.id}:${mediaId || ''}:${String(user).toLowerCase()}`);
}

/** La regla envía contenido por mensaje privado (si no, solo responde el comentario). */
export const hasDm = (rule) => Boolean(String(rule?.content_msg || '').trim());

const VARIANT_SEP = '\n---\n';

/** Variantes de un texto: separadas por una línea que solo contiene ---. */
export function splitVariants(text) {
  return String(text || '').split(/\r?\n[ \t]*---[ \t]*\r?\n/).map((v) => v.trim()).filter(Boolean);
}

export const joinVariants = (list) => list.map((v) => String(v ?? '').trim()).filter(Boolean).join(VARIANT_SEP);

/** Una variante al azar. */
export function pickVariant(text, random = Math.random) {
  const list = splitVariants(text);
  return list.length ? list[Math.floor(random() * list.length)] : '';
}

/** Reemplaza {username} y {nombre} en los textos. */
export function render(template, vars = {}) {
  return String(template || '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null && vars[k] !== '' ? String(vars[k]) : ''))
    .replace(/ +([!?,.])/g, '$1').replace(/[ \t]{2,}/g, ' ').trim(); // conserva saltos de línea
}

export function isConfirmation(text, words) {
  const t = normalize(text).replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return words.some((w) => t === w || t.startsWith(`${w} `));
}
