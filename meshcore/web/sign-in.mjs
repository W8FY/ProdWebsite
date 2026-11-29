const form = document.querySelector('#sign-in')
const status = document.querySelector('#status')
form.addEventListener('submit', async event => {
  event.preventDefault()
  const button = form.querySelector('button')
  button.disabled = true
  status.textContent = 'Signing in…'
  try {
    const response = await fetch('/meshcore/api/sign-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MeshCore-Request': '1' },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    })
    if (!response.ok) throw new Error((await response.json()).error)
    location.assign(new URLSearchParams(location.search).get('return') === 'admin' ? '/admin' : '/meshcore/tracker/')
  } catch (error) {
    status.textContent = error.message
    button.disabled = false
  }
})
