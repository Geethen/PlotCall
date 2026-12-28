import { Button, Checkbox, NativeSelect, SegmentGroup, Slider } from "@chakra-ui/react";
import { COLORMAP_INDEX } from "@developmentseed/deck.gl-raster/gpu-modules";
import colormapsPngUrl from "@developmentseed/deck.gl-raster/gpu-modules/colormaps.png";
import { ColormapPreview, ExternalLink, HelpTooltip, RangeSlider } from "../shared/index.js";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import type { Theme } from "../theme/theme.js";
import "./control-panel.css";
import { CAN_COMPARE, NUM_BANDS, NUM_YEARS, YEAR_A, YEAR_B, YEAR_ORIGIN } from "../aef/constants.js";
import { DATE_A, DATE_B, TWO } from "../campaign.js";
import type { FeatureSet } from "../aef/dequantize.js";
import type { RgbSettings } from "../aef/render-tile.js";
import type { LogisticOptions } from "../analysis/logistic.js";
import type { AnalysisStatus } from "../analysis/tile-analysis.js";
import { CLUSTER_COLORS, MAX_CLUSTERS } from "../gpu/cluster-overlay.js";

/** What the map shows. */
export type Mode = "rgb" | "similarity" | "clusters" | "classifier" | "change";

/** How the cluster centroids are fitted (step 3: e-means is the default, k-means is kept to compare). */
export type FitMethod = "emeans" | "kmeans";

/** A clicked pixel and its embedding. */
export type LabeledPoint = {
  /** Put there by "Seed the classifier from the picked clusters" (a re-seed replaces these, not clicked ones). */
  seeded?: boolean;
  /** Clicked longitude. */
  longitude: number;
  /** Clicked latitude. */
  latitude: number;
  /** The pixel's dequantized 64-band vector. */
  vector: Float32Array;
  /** 1 for a positive example, 0 for a negative one. */
  label: 0 | 1;
};

/** The result of fitting the centroids. */
export type ClusterFit = {
  /** `k` row-major centroids of `dims` values. */
  centroids: Float32Array;
  /** Per-centroid bias for the assignment graph: zeros (k-means, dot product) or -|c|^2/2 (e-means, Euclidean). */
  bias: Float32Array;
  /** Which feature space and fit this is. */
  feature: FeatureSet;
  method: FitMethod;
  /** Mean squared distance of the sample to its nearest centroid (Euclidean for e-means, 1 - cos for k-means). */
  loss: number | null;
  /** the time index of the tiles the fit sampled (the first date for a pair view, the selected year otherwise) */
  sampleYearIdx: number;
  /** Number of clusters. */
  k: number;
  /** Number of pixels the fit used. */
  sampleCount: number;
  /** Time to sample and fit, in milliseconds. */
  ms: number;
};

type ColormapName = keyof typeof COLORMAP_INDEX;

const COLORMAP_ROW_COUNT = Object.keys(COLORMAP_INDEX).length;

const COLORMAPS: readonly ColormapName[] = [
  "magma",
  "viridis",
  "inferno",
  "plasma",
  "cividis",
  "turbo",
];

const MODES: { value: Mode; label: string }[] = [
  { value: "rgb", label: "RGB" },
  { value: "similarity", label: "Similarity" },
  { value: "clusters", label: "Clusters" },
  { value: "classifier", label: "Classifier" },
  ...(CAN_COMPARE ? [{ value: "change" as const, label: "Change" }] : []),
];
/** Said wherever two years are compared, when the embeddings do not reach the campaign's own dates. */
const CLAMPED = (YEAR_A !== DATE_A.year || YEAR_B !== DATE_B.year)
  ? ` The embeddings run ${YEAR_ORIGIN}–${YEAR_ORIGIN + NUM_YEARS - 1}, so ${TWO ? `${YEAR_A} and ${YEAR_B} stand` : `${YEAR_A} stands`} in for your date${TWO ? "s" : ""}.` : "";

/** The choices for each setting of the classifier's training. */
const LOGISTIC_CHOICES: {
  key: keyof LogisticOptions;
  label: string;
  /** Explanation shown in a tooltip beside the label. */
  help: string;
  /** The values offered in the select. */
  values: readonly number[];
}[] = [
  {
    key: "learningRate",
    label: "Learning rate",
    help: "How far each training step moves the weights. The embeddings are unit-length vectors and the loss is averaged over the points, so steps this large are stable. A small rate needs more steps to get anywhere.",
    values: [0.01, 0.1, 0.5, 1, 2],
  },
  {
    key: "iterations",
    label: "Steps",
    help: "How many training steps to take. Each step uses every labeled point.",
    values: [100, 500, 2000, 10000],
  },
  {
    key: "l2",
    label: "L2 penalty",
    help: "How strongly large weights are discouraged. More gives a smoother, less confident classifier. Less fits the labeled points more closely.",
    values: [0, 0.0001, 0.001, 0.01, 0.1],
  },
];

/**
 * Props for {@link ControlPanel}.
 */
export type ControlPanelProps = {
  /** Step 3: the feature space of Similarity / Clusters / Classifier. */
  featureSet: FeatureSet;
  onFeatureSetChange: (f: FeatureSet) => void;
  fitMethod: FitMethod;
  onFitMethodChange: (m: FitMethod) => void;
  /** Step 3: Change mode's value range and threshold (1 - cosine). */
  changeRange: [number, number];
  changeThreshold: number;
  onChangeRangeChange: (r: [number, number]) => void;
  onChangeThresholdChange: (t: number) => void;
  /** The year selector does not apply (Change mode, or the difference features). */
  yearUnused: boolean;
  /** Step 2: the patch picker, shown at the top of the panel. */
  topSlot?: ReactNode;
  yearIdx: number;
  bandLabels: readonly string[] | null;
  noEmbeddings: boolean;
  rgb: RgbSettings;
  mode: Mode;
  colormapName: ColormapName;
  opacity: number;
  showBackdrop: boolean;
  /** what a polygon or box will label is drawn in yellow */
  highlightLabel: boolean;
  onHighlightLabelChange: (on: boolean) => void;
  notice: string | null;
  query: LabeledPoint | null;
  similarityRange: [number, number];
  similarityThreshold: number;
  clusterCount: number;
  clusterFit: ClusterFit | null;
  points: readonly LabeledPoint[];
  nextLabel: 0 | 1;
  probabilityThreshold: number;
  logisticOptions: LogisticOptions;
  status: AnalysisStatus | null;
  /** ONNX Runtime execution provider, once known. */
  backend: "webgpu" | "cpu" | "cpu-fallback" | null;
  onYearIdxChange: (idx: number) => void;
  onRgbChange: (rgb: RgbSettings) => void;
  onModeChange: (mode: Mode) => void;
  onColormapNameChange: (name: ColormapName) => void;
  onOpacityChange: (value: number) => void;
  onShowBackdropChange: (show: boolean) => void;
  onSimilarityRangeChange: (range: [number, number]) => void;
  onSimilarityThresholdChange: (value: number) => void;
  onClusterCountChange: (k: number) => void;
  onRefitClusters: () => void;
  /** Clusters picked to count towards labels (and to seed the classifier). */
  segSel: readonly number[];
  onToggleSegment: (j: number) => void;
  onSeedClassifier: () => void;
  onNextLabelChange: (label: 0 | 1) => void;
  onClearPoints: () => void;
  onProbabilityThresholdChange: (value: number) => void;
  onLogisticOptionsChange: (options: LogisticOptions) => void;
  /** The AlphaEarth overlay on or off (the same switch as Map controls' checkbox). */
  showEmbedding: boolean;
  onShowEmbeddingChange: (on: boolean) => void;
  /** The light / dark switch (theme/theme.ts); the button sits in this panel's header. */
  theme: Theme;
  onThemeChange: (t: Theme) => void;
};

/**
 * Overlay control panel, restyled as the same card as the two right-hand panels (glass surface, 500-weight
 * section headers with a caret, hairline between sections: `.hdr`/`.card` of layers/layers.css) and reorganised
 * so that each slider and checkbox sits on a row with its own label and its current value:
 *
 *   Model maps  (open maps, then how they are drawn, then the class mask: what labelling starts from)
 *   Labelling tools  (open; the tool picker always shown, its Overlay switch in the header)
 *     Tool (always shown) · <Tool> settings · Location & year · Result display · Engine & diagnostics
 *
 * Collapsed sections stay MOUNTED (hidden), so what they show is still in the DOM and nothing is re-fetched or
 * re-fitted by opening one. Engine & diagnostics starts collapsed, as the app's reference cards do.
 */
export function ControlPanel(props: ControlPanelProps) {
  const { mode, onModeChange } = props;
  const [open, setOpen] = useState(true);
  const modeName = MODES.find((m) => m.value === mode)!.label;
  return (
    <aside className="cp" data-testid="control-side">
      <div className="cp-head">
        <button type="button" className="cp-title" aria-expanded={open} onClick={() => setOpen((o) => !o)}
          title="Collapse or expand this panel">
          <span className="title">Maps &amp; tools</span>
          <span className="caret" aria-hidden="true">{open ? "▾" : "▸"}</span>
        </button>
        <button type="button" className="cp-pill" data-testid="theme-toggle" aria-pressed={props.theme === "dark"}
          title="Switch between the light and the dark theme (remembered in this browser)"
          onClick={(e) => { props.onThemeChange(props.theme === "dark" ? "light" : "dark"); e.currentTarget.blur(); }}>
          {props.theme === "dark" ? "☀ Light" : "☾ Dark"}
        </button>
      </div>
      <div className="cp-scroll" hidden={!open}>
        {props.topSlot && <Section id="model-map" title="Model maps">{props.topSlot}</Section>}

        <Section id="tools" title="Labelling tools"
          hint={
            <Checkbox.Root size="sm" className="cp-check" checked={props.showEmbedding}
              onCheckedChange={(d) => props.onShowEmbeddingChange(d.checked === true)}>
              <Checkbox.HiddenInput data-testid="embed-on" />
              <Checkbox.Control />
              <Checkbox.Label>Overlay</Checkbox.Label>
            </Checkbox.Root>
          }>
          <div className="cp-row" data-testid="tool-picker">
            <div className="cp-lab"><span className="name">Tool
              <HelpTooltip label="About the tools">
                {"The AlphaEarth embedding tools, drawn over the basemap.\n\n" +
                  "• Similarity: how close each pixel is to one you click.\n" +
                  "• Clusters: pixels grouped by how alike they are; pick clusters to label them.\n" +
                  "• Classifier: a model trained on the points you click.\n" +
                  (CAN_COMPARE ? `• Change: how much each pixel moved between ${YEAR_A} and ${YEAR_B}.\n` : "") +
                  "• RGB: three of the 64 embedding bands as red, green and blue."}
              </HelpTooltip></span></div>
            <SegmentGroup.Root
              size="xs"
              width="full"
              // five tools must fit the panel: the items share the width instead of widening the row
              css={{ "& [data-part=item]": { flex: 1, minWidth: 0, justifyContent: "center", paddingInline: "4px" } }}
              value={mode}
              onValueChange={(details) => {
                if (!details.value) return;
                onModeChange(details.value as Mode);
                // a tool draws on the embeddings: choosing one switches the overlay on
                if (details.value !== "rgb" && !props.showEmbedding) props.onShowEmbeddingChange(true);
              }}
            >
              <SegmentGroup.Indicator />
              <SegmentGroup.Items items={MODES} />
            </SegmentGroup.Root>
            <p className="cp-note">{MODE_NOTE[mode]}</p>
            {props.noEmbeddings && <p className="cp-note err" role="alert">The satellite embeddings could not be reached, so these tools
              will not work. Drawing, painting and saving still do. Reload the page to try again.</p>}
            {!props.showEmbedding && !props.noEmbeddings && <p className="cp-note">The overlay is off: choosing a tool (or ticking Overlay) switches it
              on, and with it the classifier, cluster and change masks that can narrow a polygon.</p>}
          </div>

        <Section id="settings" title={`${modeName} settings`}>
          {CAN_COMPARE && (mode === "similarity" || mode === "clusters" || mode === "classifier") && <FeatureSelect {...props} />}
          {mode === "change" && <ChangeControls {...props} />}
          {mode === "similarity" && <SimilarityControls {...props} />}
          {mode === "clusters" && <ClusterControls {...props} />}
          {mode === "classifier" && <ClassifierControls {...props} />}
          {mode === "rgb" && <RgbControls {...props} />}
          {props.notice && <p className="cp-note warn">{props.notice}</p>}
        </Section>

        <Section id="loc" title="Year"><EmbeddingYear {...props} /></Section>

        {mode !== "rgb" && (
          <Section id="display" title="Result display">
            <DisplayControls {...props} />
          </Section>
        )}

        <Section id="engine" title="Engine & diagnostics" defaultOpen={false}>
          <p className="cp-note">
            Runs small{" "}
            <ExternalLink href="https://onnxruntime.ai/docs/tutorials/web/">ONNX Runtime Web</ExternalLink>{" "}
            models over every loaded tile of 64-band AlphaEarth embeddings, on WebGPU when the browser has it and on
            the CPU (WebAssembly) when not.
          </p>
          <div className="cp-line">
            <span>Backend</span>
            <b data-testid="backend">
              {props.backend === null ? "detecting…" : props.backend === "webgpu" ? "WebGPU" : props.backend === "cpu-fallback" ? "CPU (WebGPU failed)" : "CPU"}
            </b>
          </div>
          {mode !== "rgb" && <EngineControls {...props} />}
        </Section>

        <p className="cp-note cp-src">
          <ExternalLink href="https://source.coop/tge-labs/aef-mosaic">AlphaEarth Foundations GeoZarr Mosaic</ExternalLink>{" "}
          — annual 10 m embeddings, 2017–2025.
        </p>
        </Section>
      </div>
    </aside>
  );
}

const MODE_NOTE: Record<Mode, string> = {
  rgb: "Three embedding bands as red, green and blue.",
  similarity: "Click a pixel: every pixel on screen is coloured by its cosine similarity to it.",
  clusters: "Pixels grouped by how alike their embeddings are.",
  classifier: "Click examples of what you are looking for and what you are not.",
  change: `Each pixel is coloured by how far its embedding moved between ${YEAR_A} and ${YEAR_B}.${CLAMPED}`,
};

/** A collapsible titled section: the Map controls card's `.hdr` (button, caret, `aria-expanded`), remembered
 *  per browser like `setCard` in layers/imagery.ts. The body stays mounted and is hidden when closed. */
function Section({ id, title, hint, defaultOpen = true, openWhen, children }: {
  id: string; title: string; hint?: ReactNode; defaultOpen?: boolean;
  /** opens the section whenever this turns true (the embeddings group, when the overlay is switched on) */
  openWhen?: boolean; children: ReactNode;
}) {
  const key = `plotcall-map:card:cp-${id}`;
  const [open, setOpen] = useState(() => {
    try { const v = localStorage.getItem(key); return v === null ? defaultOpen : v === "1"; }
    catch { return defaultOpen; }
  });
  useEffect(() => { if (openWhen) setOpen(true); }, [openWhen]);
  const toggle = () => {
    setOpen((o) => {
      try { localStorage.setItem(key, o ? "0" : "1"); } catch { /* private mode */ }
      return !o;
    });
  };
  return (
    <section className="cp-sec" data-testid={`sec-${id}`}>
      <div className="cp-hdr">
        <button type="button" className="hdr" aria-expanded={open} onClick={(e) => { toggle(); e.currentTarget.blur(); }}>
          {title}<span className="caret" aria-hidden="true">{open ? "▾" : "▸"}</span>
        </button>
        {hint}
      </div>
      <div className="cp-body" hidden={!open}>{children}</div>
    </section>
  );
}

/** One labelled control: the label (with its "?" help) on the left, the CURRENT VALUE on the right, the control
 *  under them. Every slider, select and checkbox of the panel is one of these, so none is anonymous. */
function Row({ label, value, help, children, disabled }: {
  label: string; value?: ReactNode; help?: ReactNode; children: ReactNode; disabled?: boolean;
}) {
  return (
    <div className={"cp-row" + (disabled ? " off" : "")}>
      <div className="cp-lab">
        <span className="name">{label}{help ? <HelpTooltip label={`About ${label}`}>{help}</HelpTooltip> : null}</span>
        {value != null && <output className="val">{value}</output>}
      </div>
      {children}
    </div>
  );
}

/** Step 3: one year (as upstream) or the first year plus the difference (128-d), for the three model modes. */
function FeatureSelect({ featureSet, onFeatureSetChange }: ControlPanelProps) {
  return (
    <Row label="Features"
      help={"What each pixel is described by.\n\n" +
        "• One year: the 64 embedding values of the selected year (as before).\n" +
        `• ${YEAR_A} + difference: 128 values, the ${YEAR_A} embedding followed by ${YEAR_B} minus ${YEAR_A}, so the model can ` +
        "tell where a pixel changed. The year selector does not apply. Costs a second tile download."}>
      <SegmentGroup.Root
        size="sm"
        width="full"
        value={featureSet}
        data-testid="feature-set"
        css={{ "& [data-part=item]": { flex: 1, justifyContent: "center" } }}
        onValueChange={(details) => { if (details.value) onFeatureSetChange(details.value as FeatureSet); }}
      >
        <SegmentGroup.Indicator />
        <SegmentGroup.Items items={[{ value: "year", label: "One year" }, { value: "diff", label: `${YEAR_A} + difference` }]} />
      </SegmentGroup.Root>
    </Row>
  );
}

/** Step 3: Change mode: 1 - cosine(eA, eB) through the colormap. */
function ChangeControls({ changeRange, changeThreshold, onChangeRangeChange, onChangeThresholdChange }: ControlPanelProps) {
  return (
    <>
      <p className="cp-note">1 − cosine between a pixel's {YEAR_A} and its {YEAR_B} embedding. The year selector does not apply.</p>
      <ValueSlider
        label="Threshold" display={changeThreshold.toFixed(2)}
        help="Pixels that changed less than this are not drawn. 0 means identical embeddings; the typical stable pixel is below 0.05."
        min={0} max={1} step={0.01} value={changeThreshold} onChange={onChangeThresholdChange}
      />
      <Row label="Color range" value={`${changeRange[0].toFixed(2)} – ${changeRange[1].toFixed(2)}`}
        help="The change values that map to the two ends of the colormap.">
        <RangeSlider min={0} max={1} step={0.01} value={changeRange} onChange={onChangeRangeChange} thumbLabels={["Range min", "Range max"]} />
      </Row>
    </>
  );
}

function EmbeddingYear({
  yearUnused,
  yearIdx,
  onYearIdxChange,
}: ControlPanelProps) {
  return (
    <div className="cp-pair">
      <Row label={yearUnused ? "Year (not used here)" : "Year"} disabled={yearUnused}>
        <NativeSelect.Root size="sm" disabled={yearUnused}>
          <NativeSelect.Field
            data-testid="year-select"
            // Chakra puts `disabled` on the Root div only; the <select> itself must carry it
            {...({ disabled: yearUnused } as object)}
            title={yearUnused ? `This view compares ${YEAR_A} and ${YEAR_B}, so the year selector does not apply.` : undefined}
            value={yearIdx}
            onChange={(e) => {
              onYearIdxChange(Number(e.target.value));
              e.target.blur(); // a focused select swallows the labelling keys
            }}
          >
            {Array.from({ length: NUM_YEARS }, (_, i) => {
              const year = YEAR_ORIGIN + i;
              return (
                <option key={year} value={i}>
                  {year}
                </option>
              );
            })}
          </NativeSelect.Field>
          <NativeSelect.Indicator />
        </NativeSelect.Root>
      </Row>
    </div>
  );
}

function SimilarityControls({
  query,
  similarityRange,
  similarityThreshold,
  onSimilarityRangeChange,
  onSimilarityThresholdChange,
}: ControlPanelProps) {
  return (
    <>
      <p className="cp-note">
        {query
          ? `Query pixel: ${query.latitude.toFixed(5)}, ${query.longitude.toFixed(5)}. Click another to search again.`
          : "Click a pixel. Every pixel on screen gets its cosine similarity to it."}
      </p>
      <ValueSlider
        label="Threshold" display={similarityThreshold.toFixed(2)}
        help="Pixels less similar than this are not drawn. Similarity runs from -1 (opposite) to 1 (identical)."
        min={-1}
        max={1}
        step={0.01}
        value={similarityThreshold}
        onChange={onSimilarityThresholdChange}
      />
      <Row label="Color range" value={`${similarityRange[0].toFixed(2)} – ${similarityRange[1].toFixed(2)}`}
        help={"The similarity values that map to the two ends of the colormap.\nNarrow it to bring out differences among the most similar pixels."}>
        <RangeSlider
          min={-1}
          max={1}
          step={0.01}
          value={similarityRange}
          onChange={onSimilarityRangeChange}
          thumbLabels={["Range min", "Range max"]}
        />
      </Row>
    </>
  );
}

function ClusterControls({
  fitMethod,
  onFitMethodChange,
  clusterCount,
  clusterFit,
  onClusterCountChange,
  onRefitClusters,
  segSel,
  onToggleSegment,
  onSeedClassifier,
  featureSet,
}: ControlPanelProps) {
  return (
    <>
      <p className="cp-note">
        Centroids are fitted in JavaScript on pixels sampled from the loaded tiles
        (e-means by default, after Meta FAIR's e-means; or spherical k-means to compare); the model assigns every
        pixel to its nearest centroid.
      </p>
      <Row label="Fit">
        <SegmentGroup.Root size="xs" width="full" value={fitMethod} data-testid="fit-method"
          css={{ "& [data-part=item]": { flex: 1, justifyContent: "center" } }}
          onValueChange={(details) => { if (details.value) onFitMethodChange(details.value as FitMethod); }}>
          <SegmentGroup.Indicator />
          <SegmentGroup.Items items={[{ value: "emeans", label: "e-means" }, { value: "kmeans", label: "k-means" }]} />
        </SegmentGroup.Root>
      </Row>
      <ValueSlider
        label="Clusters" display={String(clusterCount)}
        help="How many groups to split the pixels into. The groups are fitted on the tiles loaded now, so press the fit button again after moving the map."
        min={2}
        max={MAX_CLUSTERS}
        step={1}
        value={clusterCount}
        onChange={onClusterCountChange}
      />
      <div className="cp-fit">
        <span className="cp-note" data-testid="cluster-fit">
          {clusterFit
            ? `Fit (${clusterFit.method === "emeans" ? "e-means" : "k-means"}, ${clusterFit.centroids.length / clusterFit.k}-d) on ${clusterFit.sampleCount.toLocaleString()} pixels in ${clusterFit.ms.toFixed(0)} ms` +
              (clusterFit.loss !== null ? `, ${clusterFit.method === "emeans" ? "mean squared distance" : "mean 1 − cos"} ${clusterFit.loss.toPrecision(4)}` : "")
            : "Waiting for tiles"}
        </span>
        <Button size="xs" variant="outline" onClick={onRefitClusters}>
          Fit on loaded tiles
        </Button>
      </div>
      {clusterFit && clusterFit.feature === featureSet && (
        <>
          <Row label="Counts">
            <div className="cp-swatches" data-testid="segment-picker" role="group" aria-label="Clusters that count towards labels">
              {Array.from({ length: clusterFit.k }, (_, j) => {
                const [r, g, b] = CLUSTER_COLORS[j]!;
                const on = segSel.includes(j);
                return (
                  <button key={j} type="button" className={"cp-swatch" + (on ? " on" : "")} aria-pressed={on}
                    title={`Cluster ${j}: ${on ? "counts" : "does not count"} towards labels`} data-testid={`segment-${j}`}
                    style={{ background: `rgb(${r},${g},${b})` }} onClick={(e) => { onToggleSegment(j); e.currentTarget.blur(); }}>
                    {j}
                  </button>
                );
              })}
            </div>
          </Row>
          <p className="cp-note">
            Pick the clusters that count (here, or shift-click one on the map). A box or polygon saved in this mode then
            labels only their cells. A refit clears the pick.
          </p>
          <Button size="xs" variant="outline" disabled={!segSel.length} onClick={onSeedClassifier} data-testid="seed-classifier">
            Seed the classifier from the picked clusters
          </Button>
        </>
      )}
    </>
  );
}

function ClassifierControls({
  points,
  nextLabel,
  probabilityThreshold,
  logisticOptions,
  onNextLabelChange,
  onClearPoints,
  onProbabilityThresholdChange,
  onLogisticOptionsChange,
}: ControlPanelProps) {
  const positives = points.filter((point) => point.label === 1).length;
  const negatives = points.length - positives;
  return (
    <>
      <p className="cp-note">
        Click examples of what you are looking for, and of what you are not (or
        shift-click). A logistic regression fit in JavaScript runs on every
        pixel.
      </p>
      <Row label="Next click adds a">
        <div className="cp-fit">
          <SegmentGroup.Root
            size="xs"
            value={nextLabel === 1 ? "positive" : "negative"}
            onValueChange={(details) =>
              onNextLabelChange(details.value === "negative" ? 0 : 1)
            }
          >
            <SegmentGroup.Indicator />
            <SegmentGroup.Items
              items={[
                { value: "positive", label: "Positive" },
                { value: "negative", label: "Negative" },
              ]}
            />
          </SegmentGroup.Root>
          <Button
            size="xs"
            variant="outline"
            onClick={onClearPoints}
            disabled={points.length === 0}
          >
            Clear examples
          </Button>
        </div>
      </Row>
      <p className="cp-note">
        {positives} positive, {negatives} negative
        {positives === 0 || negatives === 0
          ? " — needs at least one of each"
          : ""}
      </p>
      <ValueSlider
        label="Probability threshold" display={probabilityThreshold.toFixed(2)}
        help="Pixels the classifier rates below this are not drawn. 0.5 means more likely a match than not."
        min={0}
        max={1}
        step={0.01}
        value={probabilityThreshold}
        onChange={onProbabilityThresholdChange}
      />
      <div className="cp-trio">
        {LOGISTIC_CHOICES.map(({ key, label, help, values }) => (
          <Row key={key} label={label} help={help}>
            <NativeSelect.Root size="sm">
              <NativeSelect.Field
                value={logisticOptions[key]}
                onChange={(e) => {
                  onLogisticOptionsChange({
                    ...logisticOptions,
                    [key]: Number(e.target.value),
                  });
                  e.target.blur(); // a focused select swallows the labelling keys
                }}
              >
                {values.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
          </Row>
        ))}
      </div>
    </>
  );
}

/** What the result layer looks like: the colormap (modes with a value ramp), its opacity, and the dim
 *  embedding image under it. Previously these were spread through each mode's block and the opacity slider
 *  had no name of its own; they are one section now, each on its own labelled row. */
function DisplayControls({
  mode,
  colormapName,
  opacity,
  showBackdrop,
  onColormapNameChange,
  onOpacityChange,
  onShowBackdropChange,
  highlightLabel,
  onHighlightLabelChange,
}: ControlPanelProps) {
  return (
    <>
      {mode !== "similarity" && mode !== "rgb" && (
        <Checkbox.Root size="sm" className="cp-check" checked={highlightLabel}
          onCheckedChange={(d) => onHighlightLabelChange(d.checked === true)}>
          <Checkbox.HiddenInput data-testid="highlight-label" />
          <Checkbox.Control />
          <Checkbox.Label>
            <LabelWithHelp label="What a shape labels, in yellow">
              {mode === "clusters"
                ? "The picked clusters (click their swatches, or shift-click the map) are drawn yellow and the others faded: a polygon or box labels exactly the yellow cells inside it."
                : "Every pixel shown at or above the threshold is drawn yellow: a polygon or box labels exactly the yellow cells inside it. Untick to see the values in the colormap."}
            </LabelWithHelp>
          </Checkbox.Label>
        </Checkbox.Root>
      )}
      {mode !== "clusters" && (
        <Row label="Colormap">
          <NativeSelect.Root size="sm">
            <NativeSelect.Field
              value={colormapName}
              onChange={(e) => {
                onColormapNameChange(e.target.value as ColormapName);
                e.target.blur(); // a focused select swallows the labelling keys
              }}
            >
              {COLORMAPS.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
          <ColormapPreview
            spriteUrl={colormapsPngUrl}
            rowCount={COLORMAP_ROW_COUNT}
            rowIndex={COLORMAP_INDEX[colormapName]}
            label={colormapName}
          />
        </Row>
      )}
      <ValueSlider
        label="Result opacity" display={`${Math.round(opacity * 100)}%`}
        help="How opaque the layer this mode draws is (the similarity, change, cluster or classifier result). The model map and the basemap have their own."
        min={0}
        max={1}
        step={0.05}
        value={opacity}
        onChange={onOpacityChange}
      />
      <Checkbox.Root
        size="sm"
        className="cp-check"
        checked={showBackdrop}
        onCheckedChange={(details) =>
          onShowBackdropChange(details.checked === true)
        }
      >
        <Checkbox.HiddenInput />
        <Checkbox.Control />
        <Checkbox.Label>
          <LabelWithHelp label="Show embeddings underneath">
            Draws three of the embedding bands as a dim color image under the
            results, wherever a tile has loaded. It shows where there is data to
            click on. Turn it off to see the results over the plain basemap. The
            three bands are chosen in RGB mode.
          </LabelWithHelp>
        </Checkbox.Label>
      </Checkbox.Root>
    </>
  );
}

function EngineControls({ status }: ControlPanelProps) {
  const lastPass = status?.lastPass;
  const tileCount = status?.tileCount ?? 0;
  return (
    <div className="cp-diag">
      <p className="cp-note" data-testid="engine-status">
        {status?.busy ? "Running… " : ""}
        {lastPass
          ? `Last pass: ${lastPass.model} on ${lastPass.tiles} tiles in ${lastPass.ms.toFixed(0)} ms` +
            (lastPass.tiles > 0
              ? ` (${(lastPass.runMs / lastPass.tiles).toFixed(1)} ms per tile)`
              : "")
          : status && status.runCount > 0
            // a mode whose task exists before the tiles do (Change, the default) runs each tile as it loads,
            // inside addTile, and never makes a "pass": say what happened rather than "No pass yet"
            ? `Ran ${status.runCount} tile${status.runCount === 1 ? "" : "s"} as they loaded (${(status.runMsTotal / status.runCount).toFixed(1)} ms each)`
            : "No pass yet"}
      </p>
      <p className="cp-note">
        {tileCount} tiles loaded: {megabytes(status?.embeddingBytes)} MB of int8
        embeddings on the CPU
        {status?.firstSessionMs != null
          ? `; ONNX Runtime ready in ${status.firstSessionMs.toFixed(0)} ms`
          : ""}
      </p>
      {status?.error && <p className="cp-note err">{status.error}</p>}
    </div>
  );
}

function RgbControls({ rgb, bandLabels, onRgbChange }: ControlPanelProps) {
  return (
    <>
      <BandSlider
        label="Red band"
        value={rgb.rBandIdx}
        labels={bandLabels}
        onChange={(rBandIdx) => onRgbChange({ ...rgb, rBandIdx })}
      />
      <BandSlider
        label="Green band"
        value={rgb.gBandIdx}
        labels={bandLabels}
        onChange={(gBandIdx) => onRgbChange({ ...rgb, gBandIdx })}
      />
      <BandSlider
        label="Blue band"
        value={rgb.bBandIdx}
        labels={bandLabels}
        onChange={(bBandIdx) => onRgbChange({ ...rgb, bBandIdx })}
      />
      <Row label="Rescale range" value={`${rgb.rescaleMin.toFixed(2)} – ${rgb.rescaleMax.toFixed(2)}`}>
        <RangeSlider
          min={-1}
          max={1}
          step={0.01}
          value={[rgb.rescaleMin, rgb.rescaleMax]}
          onChange={([rescaleMin, rescaleMax]) =>
            onRgbChange({ ...rgb, rescaleMin, rescaleMax })
          }
          thumbLabels={["Rescale min", "Rescale max"]}
        />
      </Row>
    </>
  );
}

/** A label with a "?" tooltip beside it (inside a checkbox's label). */
function LabelWithHelp({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <span className="cp-inline">
      {label}
      <HelpTooltip label={`About ${label.split(":")[0]}`}>
        {children}
      </HelpTooltip>
    </span>
  );
}

function megabytes(bytes: number | undefined): string {
  return ((bytes ?? 0) / 2 ** 20).toFixed(0);
}

type ValueSliderProps = {
  label: string;
  /** The current value, written beside the label. */
  display: string;
  /** Explanation shown in a tooltip beside the label. */
  help?: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
};

function ValueSlider({
  label,
  display,
  help,
  min,
  max,
  step,
  value,
  onChange,
}: ValueSliderProps) {
  return (
    <Row label={label} value={display} help={help}>
      <Slider.Root
        size="sm"
        width="full"
        min={min}
        max={max}
        step={step}
        value={[value]}
        aria-label={[label]}
        onValueChange={(details) => onChange(details.value[0]!)}
      >
        <Slider.Control>
          <Slider.Track>
            <Slider.Range />
          </Slider.Track>
          <Slider.Thumb index={0}>
            <Slider.HiddenInput />
          </Slider.Thumb>
        </Slider.Control>
      </Slider.Root>
    </Row>
  );
}

type BandSliderProps = {
  label: string;
  value: number;
  labels: readonly string[] | null;
  onChange: (idx: number) => void;
};

function BandSlider({ label, value, labels, onChange }: BandSliderProps) {
  const bandLabel = labels?.[value] ?? `Band ${value}`;
  return (
    <ValueSlider
      label={label}
      display={bandLabel}
      min={0}
      max={NUM_BANDS - 1}
      step={1}
      value={value}
      onChange={onChange}
    />
  );
}
