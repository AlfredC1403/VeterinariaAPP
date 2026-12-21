// Monto grande que se achica hasta caber en su recuadro (.fit-money-box), según su largo: L 1,001,271,604.00 no se corta
// ni se sale. La letra no pasa del tamaño de su diseño (--fit-max).
export function fitMoney(el) {
  el.classList.add('fit-money');
  el.style.setProperty('--money-chars', String(el.textContent.length));
  return el;
}
