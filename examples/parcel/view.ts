/// <reference lib="dom" />
import type { App } from '@fgaudo/effect-tea'
import type { Message, Model } from './screen.ts'

const element = <E extends Element>(root: ParentNode, selector: string, type: new() => E): E => {
  const found = root.querySelector(selector)
  if (found instanceof type) return found
  throw new Error(`the page has no ${selector}`)
}

type Field = Extract<Model, { readonly _tag: 'Parcel' }>['correction' | 'acceptance']

/** Draws the screen's model on the elements of page.html, and gives what stops it. */
export const drawInto = (page: ParentNode, app: App<Model, Message>): () => void => {
  const status = element(page, '#status', HTMLElement)
  const details = element(page, '#details', HTMLElement)
  const address = element(page, '#address', HTMLElement)
  const price = element(page, '#price', HTMLElement)
  const connection = element(page, '#connection', HTMLElement)
  const notice = element(page, '#notice', HTMLElement)
  const sendAgain = element(page, '#send-again', HTMLButtonElement)

  const field = (selector: string, read: (model: Model) => Field) => {
    const form = element(page, selector, HTMLFormElement)
    const input = element(form, 'input', HTMLInputElement)
    const button = element(form, 'button', HTMLButtonElement)
    input.oninput = () => {
      const typed = read(app.model())?.typed
      if (typed) app.dispatch({ ...typed, value: input.value })
    }
    form.onsubmit = (event) => {
      event.preventDefault()
      const send = read(app.model())?.send
      if (send) app.dispatch(send)
    }
    return (model: Model) => {
      const shown = read(model)
      form.hidden = shown === null
      button.disabled = !shown?.send
      if (shown !== null && input.value !== shown.value) input.value = shown.value
    }
  }
  const drawCorrection = field('#correction', (model) => model._tag === 'Parcel' ? model.correction : null)
  const drawAcceptance = field('#acceptance', (model) => model._tag === 'Parcel' ? model.acceptance : null)

  sendAgain.onclick = () => {
    const model = app.model()
    if (model._tag === 'Parcel' && model.sendAgain) app.dispatch(model.sendAgain)
  }

  const draw = () => {
    const model = app.model()
    drawCorrection(model)
    drawAcceptance(model)
    details.hidden = model._tag !== 'Parcel'
    sendAgain.hidden = model._tag !== 'Parcel' || model.sendAgain === null
    switch (model._tag) {
      case 'Loading':
        status.textContent = 'Loading…'
        break
      case 'Missing':
        status.textContent = 'There is no such parcel.'
        break
      case 'Parcel':
        status.textContent = model.status
        address.textContent = model.address
        price.textContent = model.price
        connection.textContent = model.connection
        notice.textContent = model.notice
    }
  }
  draw()
  return app.subscribe(draw)
}
