import { Component } from '@angular/core';
import { Health } from './health/health';
import { Lakes } from './lakes/lakes';

@Component({
  selector: 'app-root',
  imports: [Health, Lakes],
  template: `
    <header class="top">
      <h1>Sachet <span lang="ne">सचेत</span></h1>
      <p class="scope">
        Satellite screening of Himalayan glacial lakes for abnormal growth. Lakes are
        <strong>flagged for review</strong> by people; nothing is issued automatically.
        Sachet does not forecast outbursts or their timing, and it does not detect rock/ice
        avalanches, landslide dams or slope failures. The August 2026 Rasuwa flood was a
        rock-and-ice avalanche that dammed the Lhende Khola, not a glacial lake outburst.
        This system would not have caught it.
      </p>
    </header>
    <main>
      <app-lakes />
      <app-health />
    </main>
  `,
})
export class App {}
