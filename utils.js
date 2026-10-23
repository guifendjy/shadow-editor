/** Browser-generated IDs are independent of filename and filesystem order. */
export default function uniqid(prefix = "", length = 10) {
  if (!Number.isInteger(length) || length < 1) throw new RangeError("length must be a positive integer");
  let value = "";
  while (value.length < length) value += crypto.randomUUID().replaceAll("-", "");
  return `${prefix ? `${prefix}_` : ""}${value.slice(0, length)}`;
}
