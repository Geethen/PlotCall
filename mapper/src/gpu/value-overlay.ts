import type { Texture } from "@luma.gl/core";
import type { ShaderModule } from "@luma.gl/shadertools";

/**
 * Props for the {@link ValueOverlay} shader module.
 */
export type ValueOverlayProps = {
  /** r32float texture with one model output value per pixel. */
  valueTex: Texture;
  /** The colormap sprite as a 2D array texture, one colormap per layer. */
  colormapTexture: Texture;
  /** Layer of `colormapTexture` to sample. */
  colormapIndex: number;
  /** Value drawn with the first colormap color. */
  rangeMin: number;
  /** Value drawn with the last colormap color. */
  rangeMax: number;
  /** Pixels with a value below this are not drawn. */
  threshold: number;
  /** Opacity of the drawn pixels, 0 to 1. */
  opacity: number;
  /** Brightness of the color already there, or 0 to draw over nothing. */
  backdrop: number;
  /** 1: every pixel at or above the threshold (what a polygon or box will label) is drawn in the selection's
   *  yellow instead of its colormap colour. */
  highlight: number;
  /** 1: the drawn pixels faded, in their colormap colour (the yellow is drawn on the label grid instead) */
  fadeAll: number;
};

const MODULE_NAME = "valueOverlay";

/**
 * A shader module that draws model output: pixels whose value is at least
 * `threshold` take the colormap color of the value rescaled from
 * `[rangeMin, rangeMax]`, at `opacity`.
 *
 * With `backdrop` above 0, the color already there is dimmed to that
 * brightness and stays under the output. At 0, pixels below the threshold are
 * not drawn.
 */
export const ValueOverlay = {
  name: MODULE_NAME,
  fs: `\
uniform ${MODULE_NAME}Uniforms {
  float rangeMin;
  float rangeMax;
  float threshold;
  float opacity;
  float backdrop;
  float highlight;
  float fadeAll;
  int colormapIndex;
} ${MODULE_NAME};
`,
  inject: {
    "fs:#decl": `
precision highp sampler2DArray;
uniform sampler2D valueTex;
uniform sampler2DArray valueColormapTex;
`,
    "fs:DECKGL_FILTER_COLOR": /* glsl */ `
      float valueOverlay_value = texture(valueTex, geometry.uv).r;
      bool valueOverlay_hasBackdrop = ${MODULE_NAME}.backdrop > 0.0;
      if (valueOverlay_value < ${MODULE_NAME}.threshold) {
        if (!valueOverlay_hasBackdrop) {
          discard;
        }
        color.rgb *= ${MODULE_NAME}.backdrop;
      } else {
        float valueOverlay_t = clamp(
          (valueOverlay_value - ${MODULE_NAME}.rangeMin) /
            (${MODULE_NAME}.rangeMax - ${MODULE_NAME}.rangeMin),
          0.0,
          1.0
        );
        vec3 valueOverlay_color = texture(
          valueColormapTex,
          vec3(valueOverlay_t, 0.5, float(${MODULE_NAME}.colormapIndex))
        ).rgb;
        float valueOverlay_op = ${MODULE_NAME}.opacity;
        if (${MODULE_NAME}.highlight > 0.5) {
          valueOverlay_color = vec3(1.0, 0.92, 0.0);
          valueOverlay_op = max(valueOverlay_op, 0.75);
        }
        if (${MODULE_NAME}.fadeAll > 0.5) {
          valueOverlay_op *= 0.3;
        }
        color = valueOverlay_hasBackdrop
          ? vec4(
              mix(
                color.rgb * ${MODULE_NAME}.backdrop,
                valueOverlay_color,
                valueOverlay_op
              ),
              1.0
            )
          : vec4(valueOverlay_color, valueOverlay_op);
      }
    `,
  },
  uniformTypes: {
    rangeMin: "f32",
    rangeMax: "f32",
    threshold: "f32",
    opacity: "f32",
    backdrop: "f32",
    highlight: "f32",
    fadeAll: "f32",
    colormapIndex: "i32",
  },
  getUniforms: (props: Partial<ValueOverlayProps>) => {
    return {
      rangeMin: props.rangeMin ?? 0,
      rangeMax: props.rangeMax ?? 1,
      threshold: props.threshold ?? 0,
      opacity: props.opacity ?? 1,
      backdrop: props.backdrop ?? 0,
      highlight: props.highlight ?? 0,
      fadeAll: props.fadeAll ?? 0,
      colormapIndex: props.colormapIndex ?? 0,
      valueTex: props.valueTex,
      valueColormapTex: props.colormapTexture,
    };
  },
} as const satisfies ShaderModule<ValueOverlayProps>;
