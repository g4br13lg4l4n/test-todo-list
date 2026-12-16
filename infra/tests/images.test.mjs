// Pruebas de las imágenes de contenedor (Docker local). Si Docker no está disponible, o se detecta CI
// sin INFRA_DOCKER_TESTS=1, se saltan con un aviso claro: nunca fallan por falta de Docker.
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { dockerSkipReason } from '../scripts/lib/docker.mjs'
import {
  buildImage,
  configuredUser,
  containerLogs,
  imageSizeBytes,
  isNonRoot,
  runningUid,
  startContainer,
  stopContainer,
  waitReady,
} from '../scripts/verify-images.mjs'

const skip = await dockerSkipReason()
if (skip) process.stderr.write(`\n[infra] AVISO: pruebas de imágenes omitidas: ${skip}\n`)

const MAX_IMAGE_MIB = { gateway: 400, tasks: 60 }

for (const name of ['tasks', 'gateway']) {
  describe(`imagen ${name}`, { skip, timeout: 1_000_000 }, () => {
    const tag = `todo-list-infra-test/${name}:test`
    let container
    let response

    before(async () => {
      await buildImage(name, tag)
      container = await startContainer(name, tag)
      response = await waitReady(container, name === 'gateway' ? '/.well-known/jwks.json' : '/tasks')
    })

    after(async () => {
      if (container) await stopContainer(container.id)
    })

    it('configura un usuario numérico distinto de root', async () => {
      assert.ok(isNonRoot(await configuredUser(tag)))
    })

    it('el proceso en ejecución no corre como root', async () => {
      const uids = await runningUid(container.id)
      assert.ok(uids.length > 0)
      assert.ok(uids.every((uid) => uid !== '0'), `uids en ejecución: ${uids}`)
    })

    it('respeta PORT (responde en 8123, no en el puerto por defecto)', async () => {
      assert.ok(response.status > 0, await containerLogs(container.id))
    })

    it('pesa menos del máximo razonable', async () => {
      const mib = (await imageSizeBytes(tag)) / 1024 / 1024
      assert.ok(mib < MAX_IMAGE_MIB[name], `${mib.toFixed(1)} MiB >= ${MAX_IMAGE_MIB[name]} MiB`)
    })

    if (name === 'gateway') {
      it('sirve /.well-known/jwks.json con claves públicas (sin parámetro d)', async () => {
        assert.equal(response.status, 200)
        const jwks = await response.json()
        assert.ok(Array.isArray(jwks.keys) && jwks.keys.length > 0)
        for (const key of jwks.keys) assert.equal('d' in key, false)
      })
    } else {
      it('responde 401 con WWW-Authenticate: Bearer sin token', async () => {
        assert.equal(response.status, 401)
        assert.match(response.headers.get('www-authenticate') ?? '', /^Bearer/i)
      })
    }
  })
}
