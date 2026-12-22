export interface PixelRegion {
  readonly x:number;
  readonly y:number;
  readonly width:number;
  readonly height:number;
}
export interface WindowVisual {
  readonly captureBounds:PixelRegion;
  readonly outputWidth:number;
  readonly outputHeight:number;
  readonly windowWidth:number;
  readonly windowHeight:number;
  readonly dpi:number;
  readonly windowId?:string;
  readonly windowX?:number;
  readonly windowY?:number;
  readonly layout?:string;
  readonly monitorId?:string;
  readonly seq?:number;
  readonly frame?:string;
  readonly source?:string;
}
/**
 * For inspect only. Pass the current visual and, for a selection made on an
 * earlier picture, its original visual including any Host layout identifiers.
 * A changed reference requires a new selection. Clicks use image coordinates.
 */
export declare function windowRegion(visual:WindowVisual,selection:PixelRegion,previous?:WindowVisual):PixelRegion;
