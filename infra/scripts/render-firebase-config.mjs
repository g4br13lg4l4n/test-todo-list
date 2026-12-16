// Renderiza la config de Firebase Hosting de un ambiente a partir de infra/firebase/firebase.json:
// sustituye el origen del gateway en connect-src y, opcionalmente, pasa la CSP de Report-Only a enforce.
//
// Uso:
//   node infra/scripts/render-firebase-config.mjs --gateway-url https://<gateway> --out <dir> \
//        [--project <id-firebase>] [--enforce]
// Escribe <dir>/firebase.json y <dir>/.firebaserc. No contacta con Firebase ni con GCP.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CSP_ENFORCE, CSP_REPORT_ONLY, GATEWAY_PLACEHOLDER, checkHostingConfig, isGatewayOrigin } from './lib/hosting-policy.mjs'

export const TEMPLATE_PATH = fileURLToPath(new URL('../firebase/firebase.json', import.meta.url))

/** Valida la URL del gateway y devuelve solo su origen. Lanza ante comodines, rutas, listas o http no local. */
export function normalizeGatewayOrigin(raw) {
  if (typeof raw !== 'string' || raw.trim() === '' || /[\s;,*]/.test(raw)) {
    throw new Error('GATEWAY_URL debe ser una única URL absoluta, sin espacios, comodines ni separadores')
  }
  let url
  try {
    url = new URL(raw)
  } catch {
    throw new Error('GATEWAY_URL no es una URL válida')
  }
  if (url.search || url.hash || url.username || url.password || (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error('GATEWAY_URL no debe llevar ruta, query, fragmento ni credenciales')
  }
  if (!isGatewayOrigin(url.origin)) throw new Error('GATEWAY_URL debe ser https (o http solo hacia localhost)')
  return url.origin
}

/** Devuelve una copia de la plantilla con el gateway sustituido. Lanza si el resultado incumple la política. */
export function renderHostingConfig(template, { gatewayUrl, enforce = false }) {
  const origin = normalizeGatewayOrigin(gatewayUrl)
  const config = structuredClone(template)
  for (const rule of config.hosting.headers) {
    for (const header of rule.headers) {
      header.value = header.value.replaceAll(GATEWAY_PLACEHOLDER, origin)
      if (enforce && header.key === CSP_REPORT_ONLY) header.key = CSP_ENFORCE
    }
  }
  const problems = checkHostingConfig(config, { allowPlaceholder: false })
  if (problems.length > 0) throw new Error(`La config renderizada incumple la política:\n- ${problems.join('\n- ')}`)
  return config
}

export function writeHostingBundle({ gatewayUrl, outDir, projectId = 'REPLACE_WITH_QA_FIREBASE_PROJECT_ID', enforce = false }) {
  const template = JSON.parse(readFileSync(TEMPLATE_PATH, 'utf8'))
  const config = renderHostingConfig(template, { gatewayUrl, enforce })
  mkdirSync(outDir, { recursive: true })
  writeFileSync(join(outDir, 'firebase.json'), `${JSON.stringify(config, null, 2)}\n`)
  writeFileSync(join(outDir, '.firebaserc'), `${JSON.stringify({ projects: { default: projectId } }, null, 2)}\n`)
}

function parseArgs(argv) {
  const args = { enforce: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--enforce') args.enforce = true
    else if (arg === '--gateway-url') args.gatewayUrl = argv[++i]
    else if (arg === '--out') args.outDir = argv[++i]
    else if (arg === '--project') args.projectId = argv[++i]
    else throw new Error(`Argumento desconocido: ${arg}`)
  }
  if (!args.gatewayUrl || !args.outDir) throw new Error('Uso: --gateway-url <url> --out <dir> [--project <id>] [--enforce]')
  return args
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    writeHostingBundle(parseArgs(process.argv.slice(2)))
  } catch (error) {
    process.stderr.write(`${error.message}\n`)
    process.exit(1)
  }
}
