// Вход по Face ID. Пароль лежит в телефоне зашифрованным, а ключ к нему
// iPhone отдаёт только после проверки лица (или кода телефона).
const enc = new TextEncoder();
const dec = new TextDecoder();
const random = (n) => crypto.getRandomValues(new Uint8Array(n));

export const faceSupported = () => !!globalThis.PublicKeyCredential && !!globalThis.navigator?.credentials;

const aesKey = (secret) => crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function wrapPassword(password, secret) {
  const iv = random(12);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(secret), enc.encode(password));
  return { iv, data: new Uint8Array(data) };
}

export async function unwrapPassword(wrapped, secret) {
  return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: wrapped.iv }, await aesKey(secret), wrapped.data));
}

// Спрашивает Face ID и возвращает секретный ключ этой записи.
async function faceSecret(id, salt) {
  const answer = await navigator.credentials.get({ publicKey: {
    challenge: random(32),
    allowCredentials: [{ type: 'public-key', id }],
    userVerification: 'required',
    extensions: { prf: { eval: { first: salt } } },
  } });
  const secret = answer.getClientExtensionResults().prf?.results?.first;
  if (!secret) throw new Error('Этот телефон не даёт ключ для Face ID. Входите паролем.');
  return secret;
}

// Шаг 1: создать ключ входа. Если iPhone сразу не отдал секрет, нужен шаг 2.
export async function createFace() {
  const salt = random(32);
  const created = await navigator.credentials.create({ publicKey: {
    challenge: random(32),
    rp: { name: 'Qalta' },
    user: { id: random(16), name: 'Qalta', displayName: 'Qalta' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
    extensions: { prf: { eval: { first: salt } } },
  } });
  const prf = created.getClientExtensionResults().prf;
  if (!prf?.enabled && !prf?.results) throw new Error('Этот телефон не поддерживает вход в программу по Face ID.');
  return { id: new Uint8Array(created.rawId), salt, secret: prf.results?.first };
}

// Шаг 2: получить запись для хранения в телефоне.
export async function finishFace(face, password) {
  const secret = face.secret ?? await faceSecret(face.id, face.salt);
  return { id: face.id, salt: face.salt, ...await wrapPassword(password, secret) };
}

export async function facePassword(record) {
  return unwrapPassword(record, await faceSecret(record.id, record.salt));
}
