import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { RYUK_IMAGE } from './images.ts'

/**
 * Prepares testcontainers. Call it before the first container starts.
 *
 * It lets testcontainers work when Docker runs through Colima, so that no variable has to be exported, and changes
 * nothing there when Docker is reached another way, as in CI and with Docker Desktop.
 *
 * It also pins the helper container of testcontainers, which would otherwise come from a tag that is written in
 * the library and can move. A value already in the environment is replaced: tests run pinned images only.
 */
export function useLocalDockerSocket(): void {
  process.env.RYUK_CONTAINER_IMAGE = RYUK_IMAGE
  const socket = join(homedir(), '.colima', process.env.COLIMA_PROFILE ?? 'default', 'docker.sock')
  if (!process.env.DOCKER_HOST && !existsSync('/var/run/docker.sock') && existsSync(socket)) {
    process.env.DOCKER_HOST = `unix://${socket}`
  }
  if (process.env.DOCKER_HOST === `unix://${socket}`) {
    // The container that removes what a stopped test run left behind mounts the socket from inside Colima's
    // virtual machine, where it has the standard path, not the one it has on this machine.
    process.env.TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE ??= '/var/run/docker.sock'
  }
}
