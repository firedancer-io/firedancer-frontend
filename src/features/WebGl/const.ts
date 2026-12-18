// floats per rect: x, y, w, h
export const RECT_ITEM_SIZE = 4;
export const RECT_ATTRIBUTE_NAME = "instanceRect";

export interface InstanceColorAttribute {
  name: string;
  itemSize: number;
  isNormalized?: boolean;
}
export const RECT_COLOR_ATTRIBUTE: InstanceColorAttribute = {
  name: "instanceColor",
  itemSize: 3,
};
