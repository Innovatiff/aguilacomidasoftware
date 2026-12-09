/**
 * The first screen of a phone nobody has set up: «Activa este teléfono».
 *
 * A delivery phone is turned on once, by the office, with a code read off the
 * panel (Entregas → Teléfonos). The code stands for the phone's own sign-in —
 * one that opens the route and nothing of the office — and after it the phone
 * only ever asks for a person's PIN.
 *
 * Somebody from the office uses the same app with their own account, further
 * down: that is how a route is armed before any phone has been activated.
 */

import { h, mount } from '../../lib/dom.js';
import { icon } from '../../lib/icons.js';
import { button, field, input, alert } from '../../ui/kit.js';
import { frame } from '../frame.js';
import { auth, signInWithEmailAndPassword, authMessage } from '../../firebase.js';
import { phoneLogin, cleanPhoneCode, showPhoneCode, isPhoneCode, CODE_LENGTH } from '../../lib/pin.js';
import { versionLabel } from '../../version.js';
import { langSwitch } from '../../ui/lang.js';
import { t } from '../../lib/i18n.js';

/** Whose app this is, at the top of the door: the mark and the name, on the dark of the bar. */
const doorSign = () => h('div.ent-door__hero',
  h('span.ent-door__logo', icon('truck')),
  h('div.ent-door__name', 'El Águila'),
  h('div.ent-door__sub', t('Entregas')));

/** What a refused code means, in words. */
function codeMessage(error) {
  const code = String(error?.code || '');
  if (code === 'auth/invalid-credential' || code === 'auth/user-not-found' || code === 'auth/wrong-password'
    || code === 'auth/invalid-email' || code === 'auth/user-disabled') {
    return t('Ese código no es correcto, o la oficina ya lo desactivó. Revísalo letra por letra, o pide uno nuevo.');
  }
  return authMessage(error);
}

/**
 * @param {object} [params]
 * @param {string} [params.code]  a code that came in the link the phone opened
 */
export function viewActivate({ code: given = '' } = {}) {
  let office = false;
  let busy = false;
  let problem = '';
  let typed = cleanPhoneCode(given);

  const body = h('div.ent-door');

  async function activate() {
    const login = phoneLogin(typed);
    if (!login || busy) return;
    busy = true; problem = ''; draw();
    try {
      await signInWithEmailAndPassword(auth, login.email, login.password);
      // The session listener in main.js takes it from here.
    } catch (error) {
      busy = false; problem = codeMessage(error); draw();
    }
  }

  async function enterOffice(event) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const email = form.elements.email.value.trim();
    const password = form.elements.password.value;
    if (!email || !password) { problem = t('Escribe tu correo y tu contraseña.'); draw(); return; }
    busy = true; problem = ''; draw();
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (error) {
      busy = false; problem = authMessage(error); draw();
    }
  }

  function codeForm() {
    const box = input({
      value: showPhoneCode(typed),
      id: 'ent-code',
      inputMode: 'text',
      autocomplete: 'off',
      autocapitalize: 'characters',
      spellcheck: false,
      maxLength: CODE_LENGTH + 1,
      placeholder: 'XXXX-XXXX',
      className: 'ent-code',
      'aria-label': t('Código de activación'),
      oninput: (event) => {
        typed = cleanPhoneCode(event.target.value);
        event.target.value = showPhoneCode(typed);
        go.disabled = !isPhoneCode(typed) || busy;
        if (problem) { problem = ''; draw(); }
      },
      onkeydown: (event) => { if (event.key === 'Enter') activate(); },
    });
    const go = button(busy ? t('Activando…') : t('Activar este teléfono'), {
      variant: 'primary', block: true, size: 'lg', icon: 'check',
      disabled: !isPhoneCode(typed) || busy, onClick: activate,
    });
    return h('div.stack.stack-4',
      h('div.stack.stack-2',
        h('h1.ent-door__h', t('Activa este teléfono')),
        h('p.ent-door__p', t('Escribe el código que te dan en la oficina. Se hace una sola vez; después cada quien entra con su PIN.'))),
      box,
      problem ? alert(problem, 'bad') : null,
      go,
      h('button.ent-link', { type: 'button', onclick: () => { office = true; problem = ''; draw(); } },
        t('Soy de la oficina: entrar con mi cuenta')));
  }

  function officeForm() {
    return h('form.stack.stack-4', { onsubmit: enterOffice, novalidate: true },
      h('div.stack.stack-2',
        h('h1.ent-door__h', t('Entrar como oficina')),
        h('p.ent-door__p', t('Con la misma cuenta del panel. Desde aquí puedes armar la ruta de cualquier libreta.'))),
      field({
        label: t('Correo'), id: 'ent-email',
        control: input({ id: 'ent-email', name: 'email', type: 'email', autocomplete: 'username', inputMode: 'email', autocapitalize: 'none' }),
      }),
      field({
        label: t('Contraseña'), id: 'ent-pass',
        control: input({ id: 'ent-pass', name: 'password', type: 'password', autocomplete: 'current-password' }),
      }),
      problem ? alert(problem, 'bad') : null,
      h('button.btn.btn--primary.btn--block.btn--lg', { type: 'submit', disabled: busy },
        busy ? [h('span.spinner.spinner--light'), t('Entrando…')] : [icon('check'), t('Entrar')]),
      h('button.ent-link', { type: 'button', onclick: () => { office = false; problem = ''; draw(); } },
        t('Tengo un código de activación')));
  }

  function draw() {
    mount(body,
      doorSign(),
      h('div.ent-door__card', office ? officeForm() : codeForm()),
      h('div.ent-door__foot', langSwitch({ short: true }), h('span', versionLabel())));
    // The code box is the only thing to do on this screen: it has the keyboard.
    if (!office && !busy) body.querySelector('#ent-code')?.focus({ preventScroll: true });
  }

  frame({ title: t('El Águila · Entregas'), bare: true, body });
  draw();
  if (isPhoneCode(typed)) activate();
}

/** Signed in with an account that is neither the office's nor a delivery phone's. */
export function viewNoAccess({ email = '', offline = false, rulesMissing = false, onRetry, onLeave } = {}) {
  const words = offline
    ? [t('Sin conexión'), t('No se pudo comprobar esta cuenta. Busca señal y vuelve a intentar.')]
    : (rulesMissing
      ? [t('Falta un paso en la oficina'),
          t('El código es correcto, pero la base de datos todavía no reconoce los teléfonos de entrega: falta publicar las reglas nuevas en Firebase. En cuanto se publiquen, toca «Volver a intentar».')]
      : [t('Esta cuenta no puede usar Entregas'),
          t('{email} no está activada para entregas. Pide en la oficina un código de activación para este teléfono.', { email })]);
  frame({
    title: t('El Águila · Entregas'),
    bare: true,
    body: h('div.ent-door',
      doorSign(),
      h('div.ent-door__card', h('div.stack.stack-4',
        h('div.stack.stack-2',
          h('h1.ent-door__h', words[0]),
          h('p.ent-door__p', words[1])),
        offline || rulesMissing
          ? button(t('Volver a intentar'), { variant: 'primary', block: true, size: 'lg', icon: 'refresh', onClick: onRetry })
          : null,
        button(t('Salir de esta cuenta'), { variant: 'ghost', block: true, icon: 'logout', onClick: onLeave })))),
  });
}
