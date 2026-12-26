// What the test environment lacks and React looks for when it loads.

// The event for the end of an animation. Without it, React listens for the name that older browsers gave this event,
// and a test that says "the animation has ended" is not heard.
if (!('AnimationEvent' in window)) {
  Object.defineProperty(window, 'AnimationEvent', { value: class AnimationEvent extends Event {} })
}

// Node has this channel, and it reaches the other workers: test files that run at the same time would hear each other.
const realm = crypto.randomUUID()
const NodeChannel = globalThis.BroadcastChannel
globalThis.BroadcastChannel = class extends NodeChannel {
  constructor(name: string) {
    super(`${realm}:${name}`)
  }
}
