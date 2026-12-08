//! The tray menu's "Cleaning mode" icon on macOS. Recent macOS (checked on 27.3) draws no
//! NSMenuItem image in menus at all, custom or SF Symbol, so the icon goes into the row's
//! attributed title as a text attachment instead, which it does draw. muda exposes neither the
//! NSMenuItem nor attributed titles, so this listens for any menu starting to track and dresses
//! the row by its title just before it shows.
use block2::RcBlock;
use objc2::{rc::Retained, AnyThread, MainThreadMarker};
use objc2_app_kit::{NSAttributedStringAttachmentConveniences, NSFont, NSFontAttributeName, NSImage, NSMenu, NSMenuDidBeginTrackingNotification, NSTextAttachment};
use objc2_foundation::{NSAttributedString, NSData, NSDictionary, NSMutableAttributedString, NSNotification, NSNotificationCenter, NSPoint, NSRect, NSSize, NSString};
use std::ptr::NonNull;

/// Call once on the main thread. `title` is the row's plain text; `png` its icon.
pub fn icon_on_row(title: &'static str, png: &'static [u8]) {
    let block = RcBlock::new(move |n: NonNull<NSNotification>| {
        // AppKit posts this on the main thread; bail out if that ever changes
        if MainThreadMarker::new().is_none() { return }
        let n = unsafe { n.as_ref() };
        let Some(menu) = n.object().and_then(|o| o.downcast::<NSMenu>().ok()) else { return };
        for i in 0..menu.numberOfItems() {
            let Some(item) = menu.itemAtIndex(i) else { continue };
            // the plain title is kept as-is, so the row is found again after every menu rebuild
            if item.title().to_string() != title || item.attributedTitle().is_some() {
                continue;
            }
            item.setAttributedTitle(Some(&dressed(title, png)));
        }
    });
    let center = NSNotificationCenter::defaultCenter();
    let observer = unsafe {
        center.addObserverForName_object_queue_usingBlock(Some(NSMenuDidBeginTrackingNotification), None, None, &block)
    };
    std::mem::forget(observer); // lives as long as the app
}

/// `[icon]  title` in the menu font, the icon nudged down to sit on the text's centre line.
fn dressed(title: &str, png: &[u8]) -> Retained<NSAttributedString> {
    let font = NSFont::menuFontOfSize(0.0);
    let size = 16.0;
    let image = NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(png));
    let out = NSMutableAttributedString::new();
    if let Some(image) = image {
        image.setSize(NSSize::new(size, size));
        let att = NSTextAttachment::new();
        att.setImage(Some(&image));
        att.setBounds(NSRect::new(NSPoint::new(0.0, (font.capHeight() - size) / 2.0), NSSize::new(size, size)));
        out.appendAttributedString(&NSAttributedString::attributedStringWithAttachment(&att));
    }
    let attrs = NSDictionary::from_retained_objects(&[unsafe { NSFontAttributeName }], &[Retained::into_super(Retained::into_super(font))]);
    let text = unsafe { NSAttributedString::initWithString_attributes(NSAttributedString::alloc(), &NSString::from_str(&format!("  {title}")), Some(&attrs)) };
    out.appendAttributedString(&text);
    Retained::into_super(out)
}
