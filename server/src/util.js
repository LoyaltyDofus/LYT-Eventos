'use strict';
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

function str(v, name, { min = 1, max = 100, re = null, optional = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (optional) return null;
    throw new HttpError(400, `Falta: ${name}`);
  }
  if (typeof v !== 'string' && typeof v !== 'number') throw new HttpError(400, `Valor inválido: ${name}`);
  const s = String(v).normalize('NFC').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩]/g, '').trim();
  if (s.length < min || s.length > max) throw new HttpError(400, `${name}: debe tener entre ${min} y ${max} caracteres`);
  if (re && !re.test(s)) throw new HttpError(400, `${name}: formato inválido`);
  return s;
}
function int(v, name, { min = -1e12, max = 1e12, optional = false } = {}) {
  if (v === undefined || v === null || v === '') { if (optional) return null; throw new HttpError(400, `Falta: ${name}`); }
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${name}: número inválido`);
  return n;
}
function num(v, name, { min = -1e9, max = 1e9 } = {}) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${name}: número inválido`);
  return n;
}
function bool(v) { return v === true || v === 1 || v === '1' || v === 'true'; }
function date(v, name) {
  const t = typeof v === 'number' ? v : Date.parse(v);
  if (!Number.isFinite(t) || t < 1.5e12 || t > 4.2e12) throw new HttpError(400, `${name}: fecha inválida`);
  return t;
}
function jsonParse(s, d) { try { return JSON.parse(s); } catch (e) { return d; } }
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const NAME_RE = /^[A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9'’\-_.]{1,29}$/;
const USERNAME_RE = /^[A-Za-z0-9_.-]{3,24}$/;
const PHONE_RE = /^\+?[0-9 ()-]{8,20}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
function normName(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/’/g, "'"); }

module.exports = { HttpError, str, int, num, bool, date, jsonParse, wrap, NAME_RE, USERNAME_RE, PHONE_RE, COLOR_RE, normName };
