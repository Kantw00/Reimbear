// What the test environment lacks and React looks for when it loads.

// The event for the end of an animation. Without it, React listens for the name that older browsers gave this event,
// and a test that says "the animation has ended" is not heard.
if (!('AnimationEvent' in window)) {
  Object.defineProperty(window, 'AnimationEvent', { value: class AnimationEvent extends Event {} })
}
