export interface ActionHints {
  readonly shortcutRoute?:'keys';
  readonly route:'observe'|'select'|'background'|'foreground'|'control'|'blocked';
  readonly reason:string;
  readonly actions:readonly ('inspect'|'activate'|'set'|'check'|'click'|'waitChange')[];
  readonly canReplay:false;
}
/** Suggestions for a current inspect only, never authorization or a replay plan. */
export declare function actionHints(observation:Readonly<Record<string,unknown>>,
  mode:'view'|'background'|'control',previous?:unknown,detail?:unknown):ActionHints;
