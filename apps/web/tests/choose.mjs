/** Opens one of the app's dropdowns and takes the option with this value. `button` is a selector for the dropdown, such as `#qc-project` or `[role=combobox][aria-label="View"]`. */
export async function choose(page, button, value) {
  await (await page.waitForSelector(button)).evaluate(element => { if (element.ariaExpanded !== 'true') element.click() })
  const option = `[role=listbox] [role=option][data-value="${value}"]`
  await (await page.waitForSelector(option)).evaluate(element => element.click())
  await page.waitForFunction(option => !document.querySelector(option), {}, option)
}

/** The names and values that a dropdown offers. */
export async function offered(page, button) {
  await (await page.waitForSelector(button)).evaluate(element => element.click())
  await page.waitForSelector('[role=listbox] [role=option]')
  const options = await page.$$eval('[role=listbox] [role=option]', all => all.map(option => ({ value: option.dataset.value, name: option.querySelector('span[title]').title })))
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('[role=listbox]'))
  return options
}
