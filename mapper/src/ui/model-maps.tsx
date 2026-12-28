// "Your model map": open a map a model has made, choose how it is drawn, and pick the classes a shape may label. Everything
// shown about the classes comes from the map's own legend.
import { Button, Checkbox, chakra, NativeSelect, SegmentGroup, HStack, Stack, Text } from "@chakra-ui/react";
import { useRef } from "react";
import { Field } from "../shared/index.js";
import type { BigMeta } from "../layers/imagery.js";
import type { PatchMap } from "../patchmap/load.js";
import type { BlendStyle, PatchLayerKind } from "../patchmap/render.js";
import { blendGradient, probGradient } from "../patchmap/render.js";

export type ModelMapsProps = {
  onOpen: (files: File[]) => void;
  /** the maps held in memory, the one drawn, and what is happening to it */
  names: string[];
  patch: PatchMap | null;
  onPick: (name: string) => void;
  onZoom: (name: string) => void;
  status: string;
  error: string | null;
  opacity: number;
  onOpacity: (v: number) => void;
  visible: boolean;
  onVisible: (v: boolean) => void;
  /** the large maps, drawn from the file; null = none */
  big: BigMeta | null;
  bigError: string | null;
  onBigView: (v: { on?: boolean; show?: [string, boolean]; opacity?: number }) => void;
  /** compare with another open map on the same grid ("" = off) */
  others: string[];
  diff: string;
  onDiff: (name: string) => void;
  diffNote: string;
  /** some class of an open map is a change ("A -> B"): the change / stable filters mean something */
  hasChange: boolean;
  /** the map drawn has probabilities beside it */
  hasProbs: boolean;
  layer: PatchLayerKind;
  onLayer: (l: PatchLayerKind) => void;
  blend: BlendStyle;
  onBlend: (b: BlendStyle) => void;
  lowConf: number | null;
  onLowConf: (t: number | null) => void;
  changeOnly: boolean;
  stableOnly: boolean;
  onChangeOnly: (v: boolean) => void;
  onStableOnly: (v: boolean) => void;
  classOptions: { label: string; rgb: [number, number, number] }[];
  classPick: string[];
  onClassPick: (labels: string[]) => void;
  classBusy: boolean;
};

const FRAME = { borderWidth: "1px", borderColor: "var(--line-strong)", borderRadius: "6px", p: "2" } as const;

export function ModelMaps(p: ModelMapsProps) {
  const input = useRef<HTMLInputElement>(null);
  const any = p.names.length > 0 || !!p.big;
  return (
    <Stack gap="2" data-testid="model-maps"
      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); const fs = [...e.dataTransfer.files]; if (fs.length) p.onOpen(fs); }}>
      <input ref={input} type="file" multiple hidden accept=".tif,.tiff,.qml" data-testid="map-files"
        onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ""; if (fs.length) p.onOpen(fs); }} />
      <Button size="xs" variant="outline" onClick={() => input.current?.click()} data-testid="open-map">
        {any ? "Open another model map…" : "Open a model map…"}
      </Button>
      {!any && <Text fontSize="xs" color="var(--muted)">A GeoTIFF of classes at 10 m, from R, Earth Engine or QGIS. It is read on this
        computer and sent nowhere. You can also drop it here.</Text>}
      {p.status && <Text fontSize="xs" color="var(--muted)" data-testid="map-status">{p.status}</Text>}
      {p.error && <Text fontSize="xs" color="var(--err)" data-testid="map-error" role="alert">{p.error}</Text>}
      {p.patch && (
        <Stack gap="1.5" {...FRAME}>
          {p.names.length > 1 && (
            <NativeSelect.Root size="sm">
              <NativeSelect.Field data-testid="map-select" aria-label="Model map" value={p.patch.name}
                onChange={(e) => { p.onPick(e.target.value); e.target.blur(); }}>
                {p.names.map((n) => <option key={n} value={n}>{n}</option>)}
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
          )}
          <Checkbox.Root size="sm" checked={p.visible} onCheckedChange={(d) => p.onVisible(!!d.checked)}>
            <Checkbox.HiddenInput data-testid="map-visible" />
            <Checkbox.Control />
            <Checkbox.Label>Show {p.patch.name}</Checkbox.Label>
          </Checkbox.Root>
          <Zoom name={p.patch.name} onZoom={p.onZoom} />
          <Opacity value={p.opacity} onChange={p.onOpacity} />
          {p.others.length === 0 && p.names.length > 1 && <Text fontSize="xs" color="var(--muted)">To see only what differs
            between two maps, export both with the same extent.</Text>}
          {p.others.length > 0 && (
            <Field label={p.diff && p.diffNote ? p.diffNote : "Show only where it differs from"}>
              <NativeSelect.Root size="xs">
                <NativeSelect.Field data-testid="map-diff" value={p.diff} onChange={(e) => { p.onDiff(e.target.value); e.target.blur(); }}>
                  <option value="">(show all of it)</option>
                  {p.others.map((n) => <option key={n} value={n}>{n}</option>)}
                </NativeSelect.Field>
                <NativeSelect.Indicator />
              </NativeSelect.Root>
            </Field>
          )}
        </Stack>
      )}
      {p.big && (
        <Stack gap="1.5" data-testid="big-maps" {...FRAME}>
          {p.big.names.map((n) => (
            <HStack key={n} justifyContent="space-between"><Checkbox.Root size="sm" checked={p.big!.shown.includes(n)} onCheckedChange={(d) => p.onBigView({ show: [n, !!d.checked] })}>
              <Checkbox.HiddenInput />
              <Checkbox.Control />
              <Checkbox.Label>Show {n}</Checkbox.Label>
            </Checkbox.Root><Zoom name={n} onZoom={p.onZoom} /></HStack>
          ))}
          <Opacity value={p.big.opacity} onChange={(opacity) => p.onBigView({ opacity })} />
          {p.big.readout && <Text fontSize="xs" data-testid="big-readout">{p.big.readout}</Text>}
          {p.bigError && <Text fontSize="xs" color="var(--err)">{p.bigError}</Text>}
        </Stack>
      )}
      {p.classOptions.length > 0 && <><DisplayOptions {...p} /><ClassMask {...p} /></>}
    </Stack>
  );
}

function Zoom({ name, onZoom }: { name: string; onZoom: (name: string) => void }) {
  return <chakra.button alignSelf="flex-start" fontSize="xs" textDecoration="underline" color="var(--muted)" aria-label={`Zoom to ${name}`}
    onClick={() => onZoom(name)}>Zoom to it</chakra.button>;
}

function Opacity({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <Field label={<span className="cp-lab" style={{ width: "100%" }}><span className="name">Opacity</span><output className="val">{Math.round(value * 100)}%</output></span>}>
      <input type="range" min={0} max={100} value={Math.round(value * 100)} data-testid="map-opacity" aria-label="Model map opacity"
        onChange={(e) => onChange(Number(e.target.value) / 100)} style={{ width: "100%" }} />
    </Field>
  );
}

/** How the open maps are drawn. The probability layers need a `<name>_probs.tif` beside the map. */
function DisplayOptions(p: ModelMapsProps) {
  return (
    <Stack gap="1.5" data-testid="map-display" {...FRAME}>
      {p.hasProbs && <>
      <Field label="Layer">
        <SegmentGroup.Root size="xs" value={p.layer} data-testid="patch-layer"
          onValueChange={(d) => { if (d.value) p.onLayer(d.value as PatchLayerKind); }}>
          <SegmentGroup.Indicator />
          <SegmentGroup.Items items={[{ value: "class", label: "Class" }, { value: "prob", label: "Max p" },
            { value: "blend", label: "Class × p" }]} />
        </SegmentGroup.Root>
      </Field>
      {p.layer === "blend" && (
        <>
          <Field label="Confidence as">
            <SegmentGroup.Root size="xs" value={p.blend} data-testid="patch-blend"
              onValueChange={(d) => { if (d.value) p.onBlend(d.value as BlendStyle); }}>
              <SegmentGroup.Indicator />
              <SegmentGroup.Items items={[{ value: "suppress", label: "Fade to grey" }, { value: "shade", label: "Shade (hillshade-like)" }]} />
            </SegmentGroup.Root>
          </Field>
        </>
      )}
      <Checkbox.Root size="sm" checked={p.lowConf !== null} onCheckedChange={(d) => p.onLowConf(d.checked ? 0.5 : null)}>
        <Checkbox.HiddenInput data-testid="patch-lowconf" />
        <Checkbox.Control />
        <Checkbox.Label>Low confidence only (max p &lt; t)</Checkbox.Label>
      </Checkbox.Root>
      {p.lowConf !== null && (
        <Field label={<span className="cp-lab" style={{ width: "100%" }}><span className="name">Show only where max p &lt; t</span><output className="val">{p.lowConf.toFixed(2)}</output></span>}>
          <input type="range" min={1} max={100} value={Math.round(p.lowConf * 100)} data-testid="patch-lowconf-t"
            onChange={(e) => p.onLowConf(Number(e.target.value) / 100)} style={{ width: "100%" }} />
        </Field>
      )}
      </>}
      {p.hasChange && <>
      <Checkbox.Root size="sm" checked={p.changeOnly} onCheckedChange={(d) => p.onChangeOnly(!!d.checked)}>
        <Checkbox.HiddenInput data-testid="patch-changeonly" />
        <Checkbox.Control />
        <Checkbox.Label>Change only (from ≠ to)</Checkbox.Label>
      </Checkbox.Root>
      <Checkbox.Root size="sm" checked={p.stableOnly} onCheckedChange={(d) => p.onStableOnly(!!d.checked)}>
        <Checkbox.HiddenInput data-testid="patch-stableonly" />
        <Checkbox.Control />
        <Checkbox.Label>Stable only (from = to)</Checkbox.Label>
      </Checkbox.Root>
      </>}
      <Legend {...p} />
    </Stack>
  );
}

/** The legend: class swatches, the probability ramp, or one
 *  confidence bar per class -- whichever the Layer choice draws. */
function Legend(p: ModelMapsProps) {
  const k = p.patch?.probs?.k, floor = k ? (1 / k).toFixed(2) : "";
  if (p.layer === "prob" && p.hasProbs) return (
    <chakra.div data-testid="patch-prob-legend" fontSize="2xs" pt="1" borderTopWidth="1px" borderColor="var(--line)">
      <chakra.div h="10px" borderRadius="2px" borderWidth="1px" borderColor="var(--line-strong)" style={{ background: probGradient() }} />
      <chakra.div display="flex" justifyContent="space-between"><span data-testid="prob-legend-min">{floor}</span><span>max<sub>k</sub> p<sub>k</sub> (at least 1/{k ?? "K"} with {k ?? "K"} classes)</span><span data-testid="prob-legend-max">1.00</span></chakra.div>
    </chakra.div>
  );
  if (p.layer === "blend" && p.hasProbs) return (
    <chakra.div data-testid="patch-blend-legend" fontSize="2xs" pt="1" borderTopWidth="1px" borderColor="var(--line)">
      {/* one bar per class, low confidence on the left */}
      {p.classOptions.map((o) => (
        <chakra.div key={o.label} display="flex" alignItems="center" gap="1" mb="1px">
          <chakra.div flex="1" h="8px" borderRadius="2px" style={{ background: blendGradient(o.rgb, p.blend) }} />
          <chakra.span width="56%" whiteSpace="nowrap" overflow="hidden" textOverflow="ellipsis">{o.label}</chakra.span>
        </chakra.div>
      ))}
      <chakra.div display="flex" justifyContent="space-between" width="44%"><span>max p {floor}</span><span>1.00</span></chakra.div>
    </chakra.div>
  );
  return null;                 // the buttons below carry the same colours and names
}

/** "Label only these classes": pick map classes, and a polygon or box then labels only the cells mapped as one of them
 *  (as the cluster mask does for clusters). */
function ClassMask(p: Pick<ModelMapsProps, "classOptions" | "classPick" | "onClassPick" | "classBusy">) {
  const on = new Set(p.classPick);
  const toggle = (l: string) => p.onClassPick(on.has(l) ? p.classPick.filter((x) => x !== l) : [...p.classPick, l]);
  return (
    <Stack gap="1" data-testid="class-mask">
      <HStack justifyContent="space-between">
        <Text fontSize="xs" fontWeight="600">Label only these classes</Text>
        {p.classPick.length > 0 && <chakra.button fontSize="2xs" color="var(--muted)" textDecoration="underline" onClick={() => p.onClassPick([])}>clear</chakra.button>}
      </HStack>
      <chakra.div display="flex" flexWrap="wrap" gap="1">
        {p.classOptions.map((o) => (
          <chakra.button key={o.label} data-class={o.label} aria-pressed={on.has(o.label)} onClick={() => toggle(o.label)}
            display="inline-flex" alignItems="center" gap="1" px="1.5" py="0.5" borderRadius="4px" fontSize="2xs" borderWidth="1px"
            borderColor={on.has(o.label) ? "var(--accent, #2563eb)" : "var(--line-strong)"} bg={on.has(o.label) ? "var(--accent-soft, rgba(37,99,235,.12))" : "transparent"}
            fontWeight={on.has(o.label) ? "600" : "400"}>
            <chakra.i display="inline-block" w="8px" h="8px" borderRadius="2px" style={{ background: `rgb(${o.rgb.join(",")})` }} />{o.label}
          </chakra.button>
        ))}
      </chakra.div>
      <Text fontSize="xs" color="var(--muted)">
        {p.classBusy ? "Reading the map classes under the shape…" : p.classPick.length
          ? `A polygon, box or paint now labels only its cells mapped as ${p.classPick.join(" or ")}.`
          : "Pick one or more here, or shift-click one on the map. A polygon, box or paint then labels only the cells the model map gives those classes."}
      </Text>
    </Stack>
  );
}
