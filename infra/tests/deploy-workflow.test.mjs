// Valida .github/workflows/deploy-qa.yml sin ejecutarlo: sintaxis YAML, disparadores, permisos mínimos,
// condición por variables del repositorio, WIF sin claves JSON y que ci.yml conserve sus checks requeridos.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

const read = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
const deployText = read('../../.github/workflows/deploy-qa.yml')
const deploy = parse(deployText)
const ci = parse(read('../../.github/workflows/ci.yml'))

// `on` es una clave booleana en YAML 1.1; la librería `yaml` (1.2) la deja como cadena.
const triggers = deploy.on
const jobs = deploy.jobs
const gcpJobs = Object.entries(jobs).filter(([, job]) => JSON.stringify(job).includes('google-github-actions/auth'))

describe('deploy-qa.yml', () => {
  it('se dispara por push a QA y por workflow_dispatch, y solo por eso', () => {
    assert.deepEqual(Object.keys(triggers).sort(), ['push', 'workflow_dispatch'])
    assert.deepEqual(triggers.push.branches, ['QA'])
  })

  it('declara permisos mínimos a nivel de workflow (solo lectura)', () => {
    assert.deepEqual(deploy.permissions, { contents: 'read' })
  })

  it('no despliega dos veces a la vez ni cancela un despliegue en curso', () => {
    assert.ok(deploy.concurrency.group)
    assert.equal(deploy.concurrency['cancel-in-progress'], false)
  })

  it('tiene un job de configuración que decide por vars.* y nunca falla por su ausencia', () => {
    const config = jobs.config
    assert.ok(config, 'falta el job config')
    const text = JSON.stringify(config)
    for (const name of ['GCP_PROJECT_ID', 'GCP_WORKLOAD_IDENTITY_PROVIDER', 'GCP_SERVICE_ACCOUNT']) {
      assert.ok(text.includes(`vars.${name}`), `config debe leer vars.${name}`)
    }
    assert.ok(config.outputs.enabled)
    assert.equal(config.if, undefined, 'el job config corre siempre para poder informar qué falta')
  })

  it('todos los demás jobs dependen de config y solo corren si enabled == true', () => {
    for (const [name, job] of Object.entries(jobs)) {
      if (name === 'config') continue
      assert.ok([job.needs].flat().includes('config') || JSON.stringify(job.needs).includes('config') || isDownstream(name), `${name} debe depender (directa o indirectamente) de config`)
    }
    for (const [name, job] of Object.entries(jobs)) {
      if (name === 'config') continue
      assert.match(String(job.if), /needs\.config\.outputs\.enabled == 'true'/, `${name} necesita la condición enabled`)
    }
  })

  function isDownstream(name) {
    const seen = new Set()
    const visit = (n) => {
      if (n === 'config') return true
      if (seen.has(n)) return false
      seen.add(n)
      return [jobs[n]?.needs ?? []].flat().some(visit)
    }
    return visit(name)
  }

  it('espera a que pasen los checks de CI antes de desplegar', () => {
    assert.ok(jobs['wait-ci'], 'falta el job wait-ci')
    assert.equal(jobs['wait-ci'].permissions.checks, 'read')
    const text = JSON.stringify(jobs['wait-ci'])
    for (const check of Object.values(ci.jobs).map((j) => j.name)) assert.ok(text.includes(check), `wait-ci debe esperar "${check}"`)
    for (const name of ['images', 'deploy-tasks', 'deploy-gateway', 'deploy-spa']) {
      assert.ok(jobs[name], `falta ${name}`)
    }
    assert.ok([jobs.images.needs].flat().includes('wait-ci'))
  })

  it('autentica con Workload Identity Federation: sin credentials_json ni claves', () => {
    assert.ok(gcpJobs.length >= 3)
    assert.doesNotMatch(deployText, /credentials_json|GOOGLE_CREDENTIALS|service-account.*\.json|secrets\.GCP/i)
    for (const [name, job] of gcpJobs) {
      assert.equal(job.permissions['id-token'], 'write', `${name} necesita id-token: write para WIF`)
      assert.equal(job.permissions.contents, 'read')
      const auth = job.steps.find((s) => s.uses?.startsWith('google-github-actions/auth'))
      assert.ok(auth.with.workload_identity_provider.includes('vars.GCP_WORKLOAD_IDENTITY_PROVIDER'))
    }
  })

  it('id-token: write solo existe en los jobs que usan WIF', () => {
    const wifNames = new Set(gcpJobs.map(([name]) => name))
    for (const [name, job] of Object.entries(jobs)) {
      if (job.permissions?.['id-token'] === 'write') assert.ok(wifNames.has(name), `${name} no usa WIF`)
    }
  })

  it('cada job declara sus permisos (ninguno hereda más de lo necesario)', () => {
    for (const [name, job] of Object.entries(jobs)) assert.ok(job.permissions, `${name} sin permissions`)
  })

  it('las acciones externas van fijadas por SHA de 40 caracteres o por versión mayor', () => {
    const uses = [...deployText.matchAll(/uses:\s*([^\s#]+)/g)].map((m) => m[1])
    assert.ok(uses.length > 0)
    for (const use of uses) assert.match(use, /@(v\d+|[0-9a-f]{40})$/, use)
  })

  it('no interpola secretos ni vars directamente en comandos de shell (inyección)', () => {
    for (const [, job] of Object.entries(jobs)) {
      for (const step of job.steps ?? []) {
        if (step.run) assert.doesNotMatch(step.run, /\$\{\{\s*(secrets|vars|github\.event)\./, `run con interpolación: ${step.name}`)
      }
    }
  })

  it('compila la imagen del SPA con VITE_GATEWAY_URL y renderiza la config de hosting', () => {
    const text = JSON.stringify(jobs['deploy-spa'])
    assert.ok(text.includes('VITE_GATEWAY_URL'))
    assert.ok(text.includes('render-firebase-config.mjs'))
  })

  describe('IAM servicio a servicio (ADR 0002, opción A)', () => {
    const run = (job) => (jobs[job].steps ?? []).map((s) => s.run ?? '').join('\n')

    it('tasks se despliega privado y solo la cuenta del gateway es invocador', () => {
      const tasks = run('deploy-tasks')
      assert.match(tasks, /--no-allow-unauthenticated/)
      assert.doesNotMatch(tasks, /(?<!no-)--allow-unauthenticated/)
      assert.match(tasks, /add-iam-policy-binding/)
      assert.match(tasks, /roles\/run\.invoker/)
      assert.match(JSON.stringify(jobs['deploy-tasks']), /GATEWAY_RUNTIME_SERVICE_ACCOUNT/)
      assert.doesNotMatch(tasks, /allUsers|allAuthenticatedUsers/)
    })

    it('el gateway es público (lo llama el SPA) y usa GO_SERVICE_AUTH=cloudrun-iam', () => {
      const gateway = run('deploy-gateway')
      assert.match(gateway, /(?<!no-)--allow-unauthenticated/)
      assert.match(gateway, /GO_SERVICE_AUTH=cloudrun-iam/)
    })

    it('el workflow nunca concede invocación a allUsers sobre tasks ni configura la cabecera', () => {
      assert.doesNotMatch(deployText, /allUsers|allAuthenticatedUsers/)
      assert.doesNotMatch(deployText, /X-Serverless-Authorization/)
    })

    it('la cuenta de servicio del gateway es obligatoria para desplegar', () => {
      assert.ok(JSON.stringify(jobs.config).includes('GATEWAY_RUNTIME_SERVICE_ACCOUNT'))
    })
  })
})

describe('ci.yml sigue intacto', () => {
  it('conserva los nombres de los checks requeridos', () => {
    assert.equal(ci.jobs.node.name, 'Node (lint, test, build)')
    assert.equal(ci.jobs.go.name, 'Go (vet, test, build)')
  })
})
