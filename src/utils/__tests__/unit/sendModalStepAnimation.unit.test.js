const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../../../..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

// The send modal changes height as it changes step. On iOS the unpatched pager
// loses the end of a slide that is resized, and then leaves the next step
// visible with dead buttons (a confirmation screen whose Send does nothing).
// The slide may therefore stay enabled only while the pager patch is in place.
describe('send modal step animation', () => {
  const installedVersion = JSON.parse(read('node_modules/react-native-pager-view/package.json')).version;
  const patchName = fs.readdirSync(path.join(ROOT, 'patches'))
    .find(name => /^react-native-pager-view\+.+\.patch$/.test(name));
  // The option on a line of its own, not a mention of it in a comment.
  const stepsAreAnimated = !/^\s*animationEnabled:\s*false,?\s*$/m.test(read('src/components/SendModal/SendModal.render.js'));

  it('animates steps only while a pager patch exists (otherwise set animationEnabled: false)', () => {
    expect(stepsAreAnimated && patchName === undefined).toBe(false);
  });

  it('keeps the patch for the installed pager version (port it when upgrading the pager)', () => {
    expect(patchName).toBe(`react-native-pager-view+${installedVersion}.patch`);
  });

  it('keeps every protection in the patch', () => {
    const patch = read(`patches/${patchName}`);

    // Pending layout is applied before a slide starts, and the slide starts
    // after the layout of the update that requested it.
    expect(patch).toContain('+            [strongSelf.reactPageViewController.view layoutIfNeeded];');
    expect(patch).toContain('+        dispatch_async(dispatch_get_main_queue(), start);');
    // A slide whose completion UIKit never reports is finished anyway.
    expect(patch).toContain('+- (void)recoverTransition:(NSUInteger)transition');
    expect(patch).toContain('+            complete(YES);');
    // Touch is turned back on when a page change is refused.
    expect(patch).toMatch(/\+\s+\[self enableSwipe\];\n\s+return;/);
  });

  it('runs against an installed pager that has the patch applied (run the postinstall step if not)', () => {
    const source = read('node_modules/react-native-pager-view/ios/RNCPagerView.m');

    expect(source).toContain('- (void)recoverTransition:(NSUInteger)transition');
    expect(source).toContain('dispatch_async(dispatch_get_main_queue(), start);');
  });
});
