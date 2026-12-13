// Design-only navigation. No processes, storage, network or clipboard.
const desk = document.getElementById('desk');
const modal = document.getElementById('decision');
const scenes = document.querySelectorAll('.scene');
const nav = document.querySelectorAll('nav button');

function zoom(pane) {
  const expand = pane && !pane.classList.contains('solo');
  desk.classList.toggle('focus', Boolean(expand));
  for (const card of desk.querySelectorAll('article')) {
    const selected = expand && card === pane;
    card.classList.toggle('solo', Boolean(selected));
    const label = card.querySelector('b').textContent;
    card.querySelector('.zoom').setAttribute('aria-label', selected ? 'Restore panes' : 'Maximise ' + label);
  }
}

function show(view) {
  zoom(null);
  for (const section of scenes) section.hidden = section.id !== view;
  for (const button of nav) button.setAttribute('aria-pressed', String(button.dataset.view === view));
  document.querySelector('nav [aria-pressed=true]').focus({preventScroll:true});
  window.scrollTo(0,0);
}

document.querySelectorAll('[data-view]').forEach(button => {
  button.onclick = () => show(button.dataset.view);
});
document.querySelectorAll('[data-modal]').forEach(button => {
  button.onclick = () => modal.showModal();
});
document.querySelectorAll('.zoom').forEach(button => {
  button.onclick = () => zoom(button.closest('article'));
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || modal.open) return;
  if (desk.hidden) show('desk');
  else zoom(null);
});
