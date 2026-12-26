import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {PlayService} from '../play.service';
import {PlaygroundPage} from './playground.page';

describe('PlaygroundPage', () => {
  it('adds a custom score as a number', () => {
    const playService = {addCustom: jasmine.createSpy(), activeGame: () => undefined};
    TestBed.configureTestingModule({providers: [provideRouter([]), {provide: PlayService, useValue: playService}]});
    const page = TestBed.runInInjectionContext(() => new PlaygroundPage());
    page.customEntryValue.set('1500');
    page.submitCustomEntry();
    page.submitCustomEntry();
    page.ngOnDestroy();
    expect(playService.addCustom).toHaveBeenCalledOnceWith(1500);
  });
});
