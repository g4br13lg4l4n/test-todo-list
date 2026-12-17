// Política de firestore.rules: deny-all. Parseo textual deliberadamente estricto (sin interpretar el lenguaje de
// reglas): tras quitar comentarios, debe haber al menos una sentencia `allow` y todas deben ser exactamente
// `allow read, write: if false;`. Cualquier otra forma (condiciones, request.auth, `if true`, métodos sueltos) se rechaza.

const DENY_ALL = /^allow\s+read\s*,\s*write\s*:\s*if\s+false\s*;$/

export function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

/** Devuelve la lista de problemas (vacía si las reglas son deny-all). */
export function checkDenyAllRules(text) {
  const problems = []
  if (typeof text !== 'string' || text.trim() === '') return ['las reglas están vacías']
  const code = stripComments(text)
  if (!/rules_version\s*=\s*'2'\s*;/.test(code)) problems.push("falta rules_version = '2';")
  if (!/service\s+cloud\.firestore\s*\{/.test(code)) problems.push('falta el servicio cloud.firestore')

  // `\ballow\b` hasta el primer `;`: una sentencia sin `;` final se detecta porque arrastra texto siguiente.
  const allows = [...code.matchAll(/\ballow\b[^;]*;?/g)].map((m) => m[0].trim().replace(/\s+/g, ' '))
  if (allows.length === 0) problems.push('no hay ninguna sentencia allow explícita (falta `allow read, write: if false;`)')
  for (const allow of allows) {
    if (!DENY_ALL.test(allow)) problems.push(`sentencia allow no permitida: «${allow}» (solo \`allow read, write: if false;\`)`)
  }
  return problems
}
