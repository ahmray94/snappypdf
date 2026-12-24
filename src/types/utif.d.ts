declare module "utif" {
  export interface IFD {
    width: number;
    height: number;
    data: Uint8Array;
    t256?: number[];
    t257?: number[];
    t258?: number[];
    t259?: number[];
    t262?: number[];
    t282?: number[];
    t283?: number[];
    t296?: number[];
    [tag: string]: unknown;
  }

  export function decode(buffer: ArrayBuffer): IFD[];
  export function decodeImage(buffer: ArrayBuffer, ifd: IFD): void;
  export function toRGBA8(ifd: IFD): Uint8Array;
  export function encodeImage(rgba: Uint8Array, w: number, h: number, metadata?: Record<string, unknown>): ArrayBuffer;
  export function encode(ifds: Record<string, unknown>[]): ArrayBuffer;
}
