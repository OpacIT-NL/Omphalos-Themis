const form = document.querySelector('#server-form');
const input = document.querySelector('#server-url');
const error = document.querySelector('#error');
const button = document.querySelector('#connect');

window.dominoDesktop.getServerSetup().then(setup => {
  input.value = setup.configuredUrl || '';
  error.textContent = setup.error || '';
}).catch(reason => { error.textContent = reason.message; });

form.addEventListener('submit', async event => {
  event.preventDefault();
  error.textContent = '';
  button.disabled = true;
  button.textContent = 'Saving…';
  try {
    await window.dominoDesktop.saveServerUrl(input.value);
    button.textContent = 'Restarting…';
  } catch (reason) {
    error.textContent = reason.message;
    button.disabled = false;
    button.textContent = 'Save and connect';
  }
});
