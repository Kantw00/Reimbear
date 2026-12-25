import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Lets testcontainers work when Docker runs through Colima, so that no variable has to be exported. Call it before
 * the first container starts. It changes nothing when Docker is reached another way, as in CI and with Docker
 * Desktop.
 */
export function useLocalDockerSocket(): void {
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
