// Runs before the page is painted for the first time, while the app is still on its way. Whoever chose the dark mode gets
// a dark screen at once, and no white one before it. The names and the colours are those of the theme, which a test
// compares. In a file of its own, because the content security policy refuses a script that stands in the page.
;(() => {
  let choice = null
  try {
    choice = localStorage.getItem('reimbear.theme')
  } catch {
    // The browser keeps nothing: the page is light, as for everybody who chose nothing.
  }
  const isDark = choice === 'dark' || (choice === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  if (!isDark) return
  const ground = '#1B0F0A'
  document.documentElement.style.backgroundColor = ground
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', ground)
})()
