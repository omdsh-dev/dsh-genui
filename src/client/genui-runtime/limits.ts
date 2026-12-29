/** Resource limits shared by GenUI repair, validation, and rendering. */
export const GENUI_LIMITS = {
  /** Maximum nesting depth of the component tree. */
  maxDepth: 8,
  /** Maximum total nodes across the whole spec. */
  maxNodes: 200,
  /** Maximum length of any plain string field. */
  maxString: 2000,
  /** Maximum length of a `code` body. */
  maxCode: 12_000,
  /** Maximum iframe height for a file-backed visual (inline visuals stay at 4096). */
  maxVisualFileHeight: 20_000,
  /** Copy preview only; clipboard text keeps the existing maxCode limit. */
  maxCopyPreview: 2000,
  maxCopyPreviewLines: 30,
  /** Maximum length of a mermaid source. */
  maxMermaid: 8000,
  /** Maximum `grid` columns. */
  maxGridCols: 12,
  /** Maximum `tabs` count. */
  maxTabs: 12,
  /** Bounded gallery/slide counts; carousel children also consume maxNodes. */
  maxCarouselItems: 24,
  maxImageGroupItems: 24,
  /** Maximum `accordion` items. */
  maxAccordionItems: 24,
  /** Maximum `list` items. */
  maxListItems: 50,
  /** Maximum `select`/`radio` options. */
  maxOptions: 50,
  /** Maximum `table` rows / columns. */
  maxTableRows: 50,
  maxTableCols: 12,
  /** Maximum `chart` data points per series. */
  maxChartPoints: 60,
  /** Maximum `plot` series and per-series parameters. */
  maxPlotSeries: 8,
  maxPlotParams: 6,
  /** Maximum computed fields evaluated for one GenUI specification. */
  maxComputedFields: 50,
  /** Maximum `scene3d` meshes. */
  maxMeshes: 5,
  maxMapLocations: 50,
  maxMapRoutes: 8,
  maxMapRoutePoints: 500,
  /** Maximum editable text length and entity-card record counts. */
  maxEditorChars: 12_000,
  maxEntityMetadata: 24,
  maxEntityActions: 8,
  /** Social post previews: posts per X thread, images per post, text length. */
  maxXThreadPosts: 25,
  maxSocialImages: 4,
  maxXPostText: 10_000,
  maxLinkedInText: 6000,
  /** Maximum `quiz` options. */
  maxQuizOptions: 8,
  /** Maximum `steps` / `timeline` / `breadcrumb` / `keyvalue` entries. */
  maxSteps: 24,
  maxTimelineItems: 24,
  maxBreadcrumbItems: 12,
  maxKeyValuePairs: 24,
  /** Maximum `schedule` / `gantt` top-level rows and items per group. */
  maxScheduleRows: 60,
  maxScheduleItemsPerGroup: 60,
  /** Maximum `file-tree` nesting. */
  maxTreeDepth: 6,
  /** Maximum `blocks` figure rows / cells per row. Cells are data, not nodes,
   *  so a wide figure still costs one node against `maxNodes`. */
  maxBlocksRows: 14,
  maxBlocksCells: 16,
  /** Maximum `diagram` nodes / edges / zones / focal accents. */
  maxDiagramNodes: 9,
  maxDiagramEdges: 12,
  maxDiagramZones: 3,
  maxDiagramFocal: 2,
  maxDiagramLabel: 14,
  /** Maximum depth of an `echart` option object. */
  maxEChartOptionDepth: 10,
  /** Maximum length of any single array inside an `echart` option. */
  maxEChartArrayLen: 500,
  /** Maximum entries traversed while sanitizing an `echart` option. */
  maxEChartOptionNodes: 2000,
  /** Maximum nesting depth of a `json` node value. Deeper payloads cannot be
   *  serialized by the block fingerprints (`JSON.stringify`) or drawn by the
   *  JSON tree without overflowing the stack. */
  maxJsonDepth: 32,
} as const
