import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LakeDirectory } from '../core/lake-directory';

/** A link to a lake, shown as "Name (ID)", or the ID alone when the lake has no name. */
@Component({
  selector: 'sx-lake-ref',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<a [routerLink]="['/lakes', lakeId()]">@if (name()) { <span class="name">{{ name() }}</span> }<code>{{ name() ? '(' + lakeId() + ')' : lakeId() }}</code></a>`,
  styles: `a { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 0 6px; } .name { font-weight: 500; } code { color: var(--slate); }`,
})
export class LakeRef {
  readonly lakeId = input.required<string>();
  /** Use when the caller already has the name; otherwise it is looked up. */
  readonly knownName = input<string | null | undefined>(undefined);
  private readonly directory = inject(LakeDirectory);
  protected readonly name = computed(() => (this.knownName() !== undefined ? this.knownName() : this.directory.name(this.lakeId())));
}
