/**
 * The world asks for distances hundreds of thousands of times while it is built and in every frame, and the
 * built-in answers slowly and leaves something behind to be cleared up each time (it guards against numbers far
 * larger than a park). A plain square root does neither.
 */
const slow = Math.hypot;
Math.hypot = function hypot(a, b, c) {
  if (arguments.length === 2) return Math.sqrt(a * a + b * b);
  if (arguments.length === 3) return Math.sqrt(a * a + b * b + c * c);
  return slow.apply(Math, arguments);
};
