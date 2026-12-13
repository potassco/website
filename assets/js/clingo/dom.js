/**
 * Creates an element: h("button", {class: "x", onclick: f}, "Run").
 *
 * Properties starting with "on" add event listeners, `true` sets an empty
 * attribute, and null, undefined, and false are left out. Children may be
 * strings, elements, or (nested) arrays of them.
 */
export const h = (tag, props = {}, ...children) => {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith("on")) {
      element.addEventListener(key.slice(2), value);
    } else {
      element.setAttribute(key, value === true ? "" : String(value));
    }
  }
  element.append(
    ...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false),
  );
  return element;
};
