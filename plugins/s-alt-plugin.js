export default function AltDirectivePlugin({ el, expression, execute }) {
  const tagName = el?.tagName?.toLowerCase();
  const supportsAlt =
    tagName === 'img' ||
    tagName === 'area' ||
    (tagName === 'input' && el.type.toLowerCase() === 'image');

  if (!supportsAlt) {
    throw new TypeError('The alt directive requires an img, area, or image input element.');
  }

  el.setAttribute('alt', execute(expression));
}
