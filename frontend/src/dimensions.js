export const dimensions = ['length_mm', 'width_mm', 'height_mm'];

export function stockSize(item) {
  return dimensions.map((name) => item[name]).join(' × ');
}
