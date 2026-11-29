// The protected pages reuse W8FY's Bootstrap navigation markup. Keep the menu
// behavior local so scripts from external CDNs cannot access workshop records.
const toggle = document.querySelector('.site-header-main .navbar-toggle')
const navigation = document.getElementById('navigation')
const menus = [...navigation.querySelectorAll('.dropdown-toggle')]
toggle.setAttribute('aria-expanded', 'false')
toggle.setAttribute('aria-controls', 'navigation')

function openMenu(selected) {
  for (const menu of menus) {
    const open = menu === selected
    menu.parentElement.classList.toggle('open', open)
    menu.setAttribute('aria-expanded', String(open))
  }
}

function collapse(open) {
  navigation.classList.toggle('in', open)
  toggle.setAttribute('aria-expanded', String(open))
  if (!open) openMenu(null)
}

toggle.addEventListener('click', () => collapse(!navigation.classList.contains('in')))
for (const menu of menus) {
  menu.addEventListener('click', event => {
    event.preventDefault()
    openMenu(menu.getAttribute('aria-expanded') === 'true' ? null : menu)
  })
  menu.addEventListener('keydown', event => {
    if (![' ', 'ArrowDown'].includes(event.key)) return
    event.preventDefault()
    openMenu(menu)
    menu.parentElement.querySelector('.dropdown-menu a')?.focus()
  })
}
document.addEventListener('click', event => {
  if (!event.target.closest('#navbar')) openMenu(null)
})
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return
  const open = menus.find(menu => menu.getAttribute('aria-expanded') === 'true')
  if (open) {
    openMenu(null)
    open.focus()
  } else if (navigation.classList.contains('in')) {
    collapse(false)
    toggle.focus()
  }
})
