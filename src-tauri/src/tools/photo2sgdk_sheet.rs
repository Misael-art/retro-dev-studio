//! Geometria e revisão de folhas estáticas antes da conversão indexada.
use base64::Engine as _;
use image::{Rgba, RgbaImage};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const MAX_SUGGESTIONS: usize = 2048;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(super) struct Rect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

impl Rect {
    fn right(self) -> u32 {
        self.x.saturating_add(self.width)
    }

    fn bottom(self) -> u32 {
        self.y.saturating_add(self.height)
    }

    fn inside(self, image: &RgbaImage) -> bool {
        self.width > 0
            && self.height > 0
            && self.right() <= image.width()
            && self.bottom() <= image.height()
    }

    fn union(self, other: Self) -> Self {
        let x = self.x.min(other.x);
        let y = self.y.min(other.y);
        rect(
            x,
            y,
            self.right().max(other.right()),
            self.bottom().max(other.bottom()),
        )
    }
}

fn rect(x: u32, y: u32, right: u32, bottom: u32) -> Rect {
    Rect {
        x,
        y,
        width: right.saturating_sub(x),
        height: bottom.saturating_sub(y),
    }
}

fn full(image: &RgbaImage) -> Rect {
    rect(0, 0, image.width(), image.height())
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Background {
    #[default]
    Auto,
    Keep,
    Uniform,
    Checker,
    Cells,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Anchor {
    Base,
    Center,
    Layout,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct Clip {
    pub name: String,
    pub frames: Vec<Rect>,
    pub fps: u32,
    #[serde(rename = "loop")]
    pub looping: bool,
    pub anchor: Anchor,
}

#[derive(Clone, Serialize)]
pub(super) struct Annotation {
    pub rect: Rect,
    pub text: String,
    pub ignore: bool,
}

#[derive(Serialize)]
pub(super) struct Analysis {
    pub clips: Vec<Clip>,
    pub annotations: Vec<Annotation>,
    pub empty: Vec<Rect>,
    pub background: &'static str,
    pub warnings: Vec<String>,
}

#[derive(Deserialize)]
pub struct Selection {
    pub(super) clips: Vec<Clip>,
    pub(super) background: Background,
    pub(super) ignore: Vec<Rect>,
}

#[derive(Clone, Copy)]
struct Checker {
    a: [u8; 3],
    b: [u8; 3],
    pitch: [u32; 2],
    phase: [u32; 2],
}

impl Checker {
    fn color(self, x: u32, y: u32) -> [u8; 3] {
        if ((x + self.phase[0]) / self.pitch[0] + (y + self.phase[1]) / self.pitch[1])
            .is_multiple_of(2)
        {
            self.a
        } else {
            self.b
        }
    }
}

fn rgb(pixel: &Rgba<u8>) -> [u8; 3] {
    [pixel[0], pixel[1], pixel[2]]
}

fn close(a: [u8; 3], b: [u8; 3], tolerance: u8) -> bool {
    a.iter().zip(b).all(|(x, y)| x.abs_diff(y) <= tolerance)
}

fn ranges(start: u32, end: u32, mut predicate: impl FnMut(u32) -> bool) -> Vec<(u32, u32)> {
    let mut result = Vec::new();
    let mut begin = None;
    for index in start..end {
        match (predicate(index), begin) {
            (true, None) => begin = Some(index),
            (false, Some(first)) => {
                result.push((first, index));
                begin = None;
            }
            _ => {}
        }
    }
    if let Some(first) = begin {
        result.push((first, end));
    }
    result
}

fn median(items: impl Iterator<Item = u32>) -> u32 {
    let mut values: Vec<_> = items.collect();
    values.sort_unstable();
    values.get(values.len() / 2).copied().unwrap_or(0)
}

fn edge_pixels(area: Rect) -> impl Iterator<Item = (u32, u32)> {
    (area.x..area.right())
        .flat_map(move |x| [(x, area.y), (x, area.bottom() - 1)])
        .chain((area.y..area.bottom()).flat_map(move |y| [(area.x, y), (area.right() - 1, y)]))
}

fn dominant_edge(image: &RgbaImage, area: Rect) -> ([u8; 3], usize) {
    let mut colors = HashMap::<[u8; 3], (usize, [u8; 3])>::new();
    for (x, y) in edge_pixels(area) {
        let color = rgb(image.get_pixel(x, y));
        colors
            .entry(color.map(|ch| ch / 16))
            .or_insert((0, color))
            .0 += 1;
    }
    colors
        .into_iter()
        .max_by_key(|(bucket, (count, _))| (*count, *bucket))
        .map_or(([0; 3], 0), |(_, (count, color))| (color, count))
}

fn checker(image: &RgbaImage) -> Option<Checker> {
    let a = rgb(image.get_pixel(0, 0));
    let axis = |length: u32, color: &dyn Fn(u32) -> [u8; 3]| {
        let first = (1..length).find(|&i| !close(a, color(i), 4))?;
        let b = color(first);
        let next = (first + 1..length).find(|&i| !close(b, color(i), 4))?;
        let pitch = next - first;
        if pitch < 3 || first > pitch || !close(a, color(next), 4) {
            return None;
        }
        Some((b, pitch, pitch - first))
    };
    let (b, px, ox) = axis(image.width(), &|x| rgb(image.get_pixel(x, 0)))?;
    let (other, py, oy) = axis(image.height(), &|y| rgb(image.get_pixel(0, y)))?;
    if !close(b, other, 4) {
        return None;
    }
    let model = Checker {
        a,
        b,
        pitch: [px, py],
        phase: [ox, oy],
    };
    let matching = edge_pixels(full(image))
        .filter(|&(x, y)| close(model.color(x, y), rgb(image.get_pixel(x, y)), 5))
        .count();
    (matching * 10 >= (image.width() + image.height()) as usize * 18).then_some(model)
}

fn white(pixel: &Rgba<u8>) -> bool {
    pixel[0] >= 241 && pixel[1] >= 241 && pixel[2] >= 241
}

fn gutter_cells(image: &RgbaImage) -> Vec<Vec<Rect>> {
    let horizontal = ranges(0, image.height(), |y| {
        (0..image.width())
            .filter(|&x| white(image.get_pixel(x, y)))
            .count()
            * 100
            < image.width() as usize * 96
    });
    if horizontal.iter().filter(|(a, b)| b - a >= 8).count() < 2 {
        return Vec::new();
    }
    let mut rows = Vec::new();
    for (top, bottom) in horizontal.into_iter().filter(|(a, b)| b - a >= 8) {
        let columns = ranges(0, image.width(), |x| {
            (top..bottom)
                .filter(|&y| white(image.get_pixel(x, y)))
                .count()
                * 100
                < (bottom - top) as usize * 96
        });
        let mut row = Vec::new();
        for (left, right) in columns.into_iter().filter(|(a, b)| b - a >= 8) {
            let area = rect(left, top, right, bottom);
            let (color, count) = dominant_edge(image, area);
            let inset = rect(left + 2, top + 2, right - 2, bottom - 2);
            let inner_matches = edge_pixels(inset)
                .filter(|&(x, y)| close(rgb(image.get_pixel(x, y)), color, 24))
                .count();
            if color.iter().all(|&channel| channel > 216)
                || count * 100 < (area.width + area.height) as usize * 112
                || inner_matches * 100 < (inset.width + inset.height) as usize * 108
            {
                continue;
            }
            row.push(area);
        }
        if row.len() >= 2
            && row.iter().map(|cell| cell.width).sum::<u32>() * 100 >= image.width() * 62
        {
            rows.push(row);
        }
    }
    if rows.len() >= 2 {
        rows
    } else {
        Vec::new()
    }
}

struct Matte {
    visible: Vec<bool>,
    mode: &'static str,
    cells: Vec<Vec<Rect>>,
}

fn matte(image: &RgbaImage, requested: Background) -> Matte {
    let visible = image.pixels().map(|p| p[3] >= 128).collect::<Vec<_>>();
    let mut result = Matte {
        visible,
        mode: "alpha",
        cells: Vec::new(),
    };
    if matches!(requested, Background::Keep) {
        result.mode = "keep";
        return result;
    }
    if matches!(requested, Background::Auto) && result.visible.contains(&false) {
        return result;
    }
    if matches!(requested, Background::Auto | Background::Checker) {
        if let Some(model) = checker(image) {
            clear_exterior(image, &mut result.visible, full(image), |x, y| {
                close(rgb(image.get_pixel(x, y)), model.color(x, y), 6)
            });
            result.mode = "checker";
            return result;
        }
    }
    if matches!(requested, Background::Auto | Background::Cells)
        && image.width() as u64 * image.height() as u64 <= 4_194_304
    {
        result.cells = gutter_cells(image);
        if !result.cells.is_empty() {
            clear_exterior(image, &mut result.visible, full(image), |x, y| {
                white(image.get_pixel(x, y))
            });
            for area in result.cells.iter().flatten().copied() {
                let (color, _) = dominant_edge(image, area);
                clear_exterior(image, &mut result.visible, area, |x, y| {
                    close(rgb(image.get_pixel(x, y)), color, 24)
                });
            }
            result.mode = "cells";
            return result;
        }
    }
    let (color, count) = dominant_edge(image, full(image));
    if matches!(requested, Background::Uniform)
        || (matches!(requested, Background::Auto)
            && count * 100 >= (image.width() + image.height()) as usize * 88)
    {
        clear_exterior(image, &mut result.visible, full(image), |x, y| {
            close(rgb(image.get_pixel(x, y)), color, 13)
        });
        result.mode = "uniform";
    } else {
        result.mode = "keep";
    }
    result
}

fn clear_exterior(
    image: &RgbaImage,
    visible: &mut [bool],
    area: Rect,
    is_matte: impl Fn(u32, u32) -> bool,
) {
    let width = image.width() as usize;
    let mut queue = VecDeque::new();
    let push = |x: u32, y: u32, queue: &mut VecDeque<(u32, u32)>, visible: &mut [bool]| {
        let index = y as usize * width + x as usize;
        if visible[index] && is_matte(x, y) {
            visible[index] = false;
            queue.push_back((x, y));
        }
    };
    for (x, y) in edge_pixels(area) {
        push(x, y, &mut queue, visible);
    }
    while let Some((x, y)) = queue.pop_front() {
        for (nx, ny) in [
            (x.saturating_sub(1), y),
            (x + 1, y),
            (x, y.saturating_sub(1)),
            (x, y + 1),
        ] {
            if nx >= area.x && nx < area.right() && ny >= area.y && ny < area.bottom() {
                push(nx, ny, &mut queue, visible);
            }
        }
    }
}

fn remove(visible: &mut [bool], width: u32, area: Rect) {
    for y in area.y..area.bottom() {
        let line = y as usize * width as usize;
        visible[line + area.x as usize..line + area.right() as usize].fill(false);
    }
}

fn bounds(visible: &[bool], width: u32, area: Rect) -> Option<Rect> {
    let mut left = area.right();
    let mut right = area.x;
    let mut top = area.bottom();
    let mut bottom = area.y;
    for y in area.y..area.bottom() {
        let line = y as usize * width as usize;
        for x in area.x..area.right() {
            if visible[line + x as usize] {
                left = left.min(x);
                right = right.max(x + 1);
                top = top.min(y);
                bottom = y + 1;
            }
        }
    }
    (left < right).then(|| rect(left, top, right, bottom))
}

fn run_ocr(image: &RgbaImage) -> Option<String> {
    // Optional system binary. Standard input/output only, no shell or file path.
    let mut child = Command::new("tesseract")
        .args(["stdin", "stdout", "--psm", "11", "tsv"])
        .env("OMP_THREAD_LIMIT", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut input = child.stdin.take()?;
    let output = child.stdout.take()?;
    let png = super::encode_preview_png(image)
        .ok()
        .and_then(|encoded| super::BASE64.decode(encoded).ok());
    let writer = std::thread::spawn(move || {
        if let Some(bytes) = png {
            let _ = input.write_all(&bytes);
        }
    });
    let reader = std::thread::spawn(move || {
        let mut text = String::new();
        output.take(256 * 1024).read_to_string(&mut text).ok()?;
        Some(text)
    });
    let deadline = Instant::now() + Duration::from_secs(3);
    let success = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.success(),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                break false;
            }
        }
    };
    let _ = writer.join();
    let text = reader.join().ok().flatten();
    if success {
        text
    } else {
        None
    }
}

fn label_annotations(image: &RgbaImage) -> Vec<Annotation> {
    let longest = image.width().max(image.height());
    let scaled = if longest < 900 {
        image::imageops::resize(
            image,
            image.width() * 2,
            image.height() * 2,
            image::imageops::FilterType::Nearest,
        )
    } else if longest > 1600 {
        image::imageops::thumbnail(image, 1600, 1600)
    } else {
        image.clone()
    };
    let Some(text) = run_ocr(&scaled) else {
        return Vec::new();
    };
    let mut lines = std::collections::BTreeMap::<(u32, u32, u32), Annotation>::new();
    for line in text.lines().skip(1) {
        let columns: Vec<_> = line.splitn(12, '\t').collect();
        if columns.len() != 12 || columns[0] != "5" {
            continue;
        }
        let word = columns[11].trim();
        let numbered = word.starts_with('#') && word[1..].chars().all(|c| c.is_ascii_digit());
        if columns[10].parse::<f32>().unwrap_or(-1.0) < 58.0
            || (!numbered && word.chars().filter(|c| c.is_alphabetic()).count() < 2)
        {
            continue;
        }
        let coordinates: Vec<u32> = columns[6..10]
            .iter()
            .filter_map(|p| p.parse().ok())
            .collect();
        let [x, y, w, h] = coordinates.as_slice() else {
            continue;
        };
        let sx = image.width() as f64 / scaled.width() as f64;
        let sy = image.height() as f64 / scaled.height() as f64;
        let area = rect(
            ((*x as f64 * sx).floor() as u32).saturating_sub(1),
            ((*y as f64 * sy).floor() as u32).saturating_sub(1),
            ((((x + w) as f64 * sx).ceil() as u32) + 1).min(image.width()),
            ((((y + h) as f64 * sy).ceil() as u32) + 1).min(image.height()),
        );
        if !area.inside(image) || area.height > image.height() / 8 {
            continue;
        }
        let Ok(block) = columns[2].parse() else {
            continue;
        };
        let Ok(paragraph) = columns[3].parse() else {
            continue;
        };
        let Ok(line_id) = columns[4].parse() else {
            continue;
        };
        lines
            .entry((block, paragraph, line_id))
            .and_modify(|annotation| {
                annotation.rect = annotation.rect.union(area);
                annotation.text.push(' ');
                annotation.text.push_str(word);
            })
            .or_insert_with(|| Annotation {
                rect: area,
                text: word.into(),
                ignore: true,
            });
    }
    lines.into_values().take(128).collect()
}

fn numbered_cells(image: &RgbaImage, visible: &[bool]) -> Vec<Vec<Rect>> {
    let w = image.width();
    let h = image.height();
    let guide = |x, y| {
        let [r, g, b] = rgb(image.get_pixel(x, y));
        (100..=239).contains(&r)
            && r.abs_diff(g) < 22
            && r.abs_diff(b) < 22
            && visible[(y * w + x) as usize]
    };
    let borders: Vec<_> = ranges(0, h, |y| {
        (0..w).filter(|&x| guide(x, y)).count() * 100 >= w as usize * 41
    })
    .into_iter()
    .filter(|(a, b)| b - a <= 4)
    .collect();
    let mut grid = Vec::new();
    for pair in borders.windows(2) {
        let top = pair[0].1;
        let bottom = pair[1].0;
        if bottom - top < 16 || bottom - top > h / 2 {
            continue;
        }
        let columns = ranges(0, w, |x| {
            (top..bottom).filter(|&y| guide(x, y)).count() * 100 >= (bottom - top) as usize * 45
        });
        let cells: Vec<_> = columns
            .windows(2)
            .filter_map(|pair| {
                let width = pair[1].0 - pair[0].1;
                (width >= 16 && width <= w / 2).then(|| rect(pair[0].1, top, pair[1].0, bottom))
            })
            .collect();
        if cells.len() >= 3 {
            grid.push(cells);
        }
    }
    grid
}

fn split_wide_gaps(frames: Vec<Rect>, limit: Option<u32>) -> Vec<Vec<Rect>> {
    let typical = median(frames.iter().map(|r| r.width));
    let middle_gap = median(
        frames
            .windows(2)
            .map(|r| r[1].x.saturating_sub(r[0].right())),
    );
    let limit = limit.unwrap_or_else(|| (middle_gap * 2 + 3).max(typical));
    let mut groups = Vec::new();
    let mut row: Vec<Rect> = Vec::new();
    for frame in frames {
        if row
            .last()
            .is_some_and(|previous| frame.x.saturating_sub(previous.right()) > limit)
        {
            groups.push(std::mem::take(&mut row));
        }
        row.push(frame);
    }
    if !row.is_empty() {
        groups.push(row);
    }
    groups
}

fn projection_ranges(
    counts: &[u32],
    minimum: u32,
    radius: u32,
    retry_merged: bool,
    bridge: u32,
) -> Vec<(u32, u32)> {
    let mut runs: Vec<(u32, u32)> = Vec::new();
    for (start, end) in ranges(0, counts.len() as u32, |i| counts[i as usize] > 0) {
        if let Some(previous) = runs
            .last_mut()
            .filter(|(_, right)| start - *right <= bridge)
        {
            previous.1 = end;
        } else {
            runs.push((start, end));
        }
    }
    if !retry_merged {
        return runs;
    }
    let sample = |i: u32| counts[i as usize];
    let mut result = Vec::new();
    for (left, right) in runs {
        if right - left < minimum * 4 {
            result.push((left, right));
            continue;
        }
        let mut start = left;
        for (a, b) in ranges(
            left.saturating_add(radius),
            right.saturating_sub(radius),
            |i| {
                let sides = sample(i - radius).min(sample(i + radius));
                sides >= 4 && sample(i) * 5 < sides
            },
        ) {
            let cut = a + (b - a) / 2;
            if cut - start >= minimum && right - cut >= minimum {
                result.push((start, cut));
                start = cut;
            }
        }
        result.push((start, right));
    }
    result
}

fn row_frames(visible: &[bool], width: u32, area: Rect) -> Vec<Rect> {
    let mut columns = vec![0; area.width as usize];
    for y in area.y..area.bottom() {
        let line = (y * width + area.x) as usize;
        for (column, pixel) in columns
            .iter_mut()
            .zip(&visible[line..line + area.width as usize])
        {
            *column += u32::from(*pixel);
        }
    }
    let runs = projection_ranges(
        &columns,
        (area.height / 5).max(10),
        (area.height / 15).clamp(3, 12),
        area.width > area.height * 5,
        0,
    );
    let typical = median(runs.iter().filter(|(a, b)| b - a > 4).map(|(a, b)| b - a));
    let mut frames: Vec<Rect> = Vec::new();
    for (a, b) in runs.into_iter().take(MAX_SUGGESTIONS) {
        let Some(frame) = bounds(
            visible,
            width,
            rect(area.x + a, area.y, area.x + b, area.bottom()),
        ) else {
            continue;
        };
        if let Some(previous) = frames.last_mut() {
            let gap = frame.x - previous.right();
            let small = frame.width.min(previous.width) * 3 < typical;
            if small && gap <= (typical / 6).max(1) && frame.right() - previous.x <= typical * 3 / 2
            {
                *previous = previous.union(frame);
                continue;
            }
        }
        frames.push(frame);
    }
    frames
}

fn sheet_notes(image: &RgbaImage, matte: &Matte) -> Vec<Annotation> {
    let (w, h) = image.dimensions();
    if matte.mode != "uniform" || w < 150 || h < 150 {
        return Vec::new();
    }
    let mut notes = Vec::new();
    // A palette legend is a thin rectangle with a constant sequence of solid
    // color swatches. Restrict this recognizer to the corner above the artwork.
    let top = (h / 20).min(24);
    for frame in row_frames(&matte.visible, w, rect(w / 2, 0, w, top)) {
        if frame.y > 8 || frame.width < 64 || frame.width < frame.height * 9 {
            continue;
        }
        let color_count = (frame.x..frame.right())
            .map(|x| rgb(image.get_pixel(x, frame.y + frame.height / 2)))
            .collect::<std::collections::HashSet<_>>()
            .len();
        let continuous = (frame.x..frame.right())
            .filter(|&x| {
                let first = rgb(image.get_pixel(x, frame.y));
                (frame.y..frame.bottom()).all(|y| rgb(image.get_pixel(x, y)) == first)
            })
            .count();
        if color_count >= 5 && continuous * 10 >= frame.width as usize * 8 {
            notes.push(Annotation {
                rect: frame,
                text: "Faixa de amostras de paleta".into(),
                ignore: true,
            });
        }
    }
    let end = rgb(image.get_pixel(w - 2, h - 2));
    if end.iter().all(|&value| value >= 235) && !close(end, dominant_edge(image, full(image)).0, 26)
    {
        let x = (0..w - 1)
            .rev()
            .take_while(|&x| close(end, rgb(image.get_pixel(x, h - 2)), 6))
            .count() as u32;
        let y = (0..h - 1)
            .rev()
            .take_while(|&y| close(end, rgb(image.get_pixel(w - 2, y)), 6))
            .count() as u32;
        if x >= w / 10 && x <= w / 2 && y >= h / 12 && y <= h / 2 {
            notes.push(Annotation {
                rect: rect((w - x).saturating_sub(2), (h - y).saturating_sub(2), w, h),
                text: "Bloco de créditos".into(),
                ignore: true,
            });
        }
    }
    notes
}

fn clip_name(frames: &[Rect], annotations: &[Annotation], index: usize) -> String {
    let Some(first) = frames.first() else {
        return format!("Sequência {index}");
    };
    let frame_size = median(frames.iter().map(|r| r.height)).max(12);
    let mut names = annotations
        .iter()
        .filter(|annotation| {
            annotation.ignore
                && !annotation.text.starts_with('#')
                && annotation.rect.right() <= first.x + 3
                && first.x.saturating_sub(annotation.rect.right()) <= frame_size * 3
                && annotation.rect.y < first.bottom() + frame_size / 3
                && annotation.rect.bottom() + frame_size / 3 > first.y
        })
        .collect::<Vec<_>>();
    names.sort_by_key(|annotation| (first.x.abs_diff(annotation.rect.right()), annotation.rect.y));
    let Some(name) = names.first().copied() else {
        return format!("Sequência {index}");
    };
    let mut lines: Vec<_> = names
        .into_iter()
        .filter(|other| {
            other.rect.x.abs_diff(name.rect.x) <= 12
                && other.rect.y.abs_diff(name.rect.y) <= frame_size / 2
        })
        .collect();
    lines.sort_by_key(|item| item.rect.y);
    lines
        .iter()
        .map(|item| item.text.as_str())
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(64)
        .collect()
}

fn split_at_labels(frames: &[Rect], annotations: &[Annotation]) -> Vec<Vec<Rect>> {
    let mut result = Vec::new();
    let mut first = 0;
    for (index, pair) in frames.windows(2).enumerate() {
        let left = pair[0];
        let right = pair[1];
        let separates = annotations.iter().any(|note| {
            note.ignore
                && note.rect.width >= 8
                && note.rect.x >= left.right().saturating_sub(3)
                && note.rect.right() <= right.x + 3
                && note.rect.y < right.bottom()
                && note.rect.bottom() > right.y
        });
        if separates {
            result.push(frames[first..=index].to_vec());
            first = index + 1;
        }
    }
    result.push(frames[first..].to_vec());
    result
}

fn make_clip(name: String, frames: Vec<Rect>, anchor: Anchor) -> Clip {
    Clip {
        name,
        looping: frames.len() > 1,
        frames,
        fps: 10,
        anchor,
    }
}

pub(super) fn likely_sheet(image: &RgbaImage) -> bool {
    if image.width() < 32 || image.height() < 16 {
        return false;
    }
    let matte = matte(image, Background::Auto);
    if matte.mode == "keep" {
        return false;
    }
    if !matte.cells.is_empty() {
        return true;
    }
    let (w, h) = image.dimensions();
    let mut guesses = 0;
    for (top, bottom) in ranges(0, h, |y| {
        matte.visible[(y * w) as usize..((y + 1) * w) as usize].contains(&true)
    }) {
        let frames = row_frames(&matte.visible, w, rect(0, top, w, bottom));
        guesses += frames
            .iter()
            .filter(|area| area.width >= 4 && area.height >= 5)
            .count();
        if guesses >= 4 {
            return true;
        }
    }
    false
}

pub(super) fn analyze(
    image: &RgbaImage,
    mode: Background,
    read_labels: bool,
) -> (Analysis, RgbaImage) {
    let mut matte = matte(image, mode);
    let w = image.width();
    let h = image.height();
    let mut annotations = if read_labels
        && matte.mode != "alpha"
        && w >= 120
        && h >= 90
        && u64::from(w) * u64::from(h) <= 4_194_304
    {
        label_annotations(image)
    } else {
        Vec::new()
    };
    annotations.extend(sheet_notes(image, &matte));
    let ruled = if matte.cells.is_empty()
        && matte.mode == "uniform"
        && w >= 100
        && h >= 100
        && u64::from(w) * u64::from(h) <= 4_194_304
    {
        numbered_cells(image, &matte.visible)
    } else {
        Vec::new()
    };

    if matte.cells.is_empty() {
        let separators = ranges(0, h, |y| {
            matte.visible[(y * w) as usize..((y + 1) * w) as usize]
                .iter()
                .filter(|&&p| p)
                .count()
                * 100
                >= w as usize * 78
        });
        for (a, b) in separators.into_iter().filter(|(a, b)| b - a <= 4).take(128) {
            annotations.push(Annotation {
                rect: rect(0, a, w, b),
                text: "Linha separadora".into(),
                ignore: true,
            });
        }
    }
    // Keep the matte without the suggested exclusions. The review canvas can
    // recover a label region by changing the selection, without a new scan.
    let scale = (1300.0 / w as f64).min(1100.0 / h as f64).min(1.0);
    let preview_w = (w as f64 * scale).round().max(1.0) as u32;
    let preview_h = (h as f64 * scale).round().max(1.0) as u32;
    let preview = RgbaImage::from_fn(preview_w, preview_h, |x, y| {
        let sx = (u64::from(x) * u64::from(w) / u64::from(preview_w)) as u32;
        let sy = (u64::from(y) * u64::from(h) / u64::from(preview_h)) as u32;
        if matte.visible[(sy * w + sx) as usize] {
            *image.get_pixel(sx, sy)
        } else {
            Rgba([0; 4])
        }
    });
    for note in annotations.iter().filter(|note| note.ignore) {
        remove(&mut matte.visible, w, note.rect);
    }
    let mut clips = Vec::new();
    let mut empty = Vec::new();
    if !ruled.is_empty() {
        let first_y = ruled[0][0].y.saturating_sub(2);
        if let Some(pose) = bounds(&matte.visible, w, rect(0, 0, w, first_y)) {
            clips.push(make_clip("Pose estática".into(), vec![pose], Anchor::Base));
        }
        let mut frames = Vec::new();
        let mut numbers = Vec::new();
        for cell in ruled.into_iter().flatten() {
            // Number labels live against the upper-left border of these cells.
            let number_area = rect(
                cell.x,
                cell.y,
                cell.x + cell.width / 5,
                cell.y + cell.height / 7,
            );
            remove(&mut matte.visible, w, number_area);
            annotations.push(Annotation {
                rect: number_area,
                text: "Número da célula".into(),
                ignore: true,
            });
            if bounds(&matte.visible, w, cell).is_some() {
                let number = annotations.iter().find_map(|note| {
                    let label = note.text.strip_prefix('#')?.parse::<u32>().ok()?;
                    (note.rect.x >= cell.x
                        && note.rect.right() <= cell.right()
                        && note.rect.y >= cell.y
                        && note.rect.bottom() <= cell.y + cell.height / 4)
                        .then_some(label)
                });
                numbers.push(number);
                frames.push(cell);
            } else {
                empty.push(cell);
            }
        }
        if !frames.is_empty() {
            if numbers
                .iter()
                .flatten()
                .collect::<std::collections::HashSet<_>>()
                .len()
                == frames.len()
            {
                let mut numbered: Vec<_> = numbers.into_iter().zip(frames).collect();
                numbered.sort_by_key(|(number, _)| *number);
                frames = numbered.into_iter().map(|(_, area)| area).collect();
            }
            clips.push(make_clip(
                format!("Sequência {}", clips.len() + 1),
                frames,
                Anchor::Layout,
            ));
        }
    } else if !matte.cells.is_empty() {
        for row in &matte.cells {
            let slot = median(row.iter().map(|r| r.width));
            for cells in split_wide_gaps(row.clone(), Some((slot / 3).max(8))) {
                let (used, blank): (Vec<_>, Vec<_>) = cells
                    .into_iter()
                    .partition(|&cell| bounds(&matte.visible, w, cell).is_some());
                empty.extend(blank);
                if !used.is_empty() {
                    clips.push(make_clip(
                        format!("Sequência {}", clips.len() + 1),
                        used,
                        Anchor::Layout,
                    ));
                }
            }
        }
    } else {
        let rows: Vec<_> = matte
            .visible
            .chunks_exact(w as usize)
            .map(|line| line.iter().filter(|&&p| p).count() as u32)
            .collect();
        let bands = projection_ranges(
            &rows,
            (w / 32).max(12),
            (w / 140).clamp(3, 16),
            h > w * 2,
            (w / 220).clamp(1, 6),
        );
        let mut total = 0;
        for (top, bottom) in bands {
            let frames = row_frames(&matte.visible, w, rect(0, top, w, bottom));
            for group in split_wide_gaps(frames, None)
                .iter()
                .flat_map(|group| split_at_labels(group, &annotations))
            {
                if total + group.len() > MAX_SUGGESTIONS {
                    break;
                }
                total += group.len();
                clips.push(make_clip(
                    clip_name(&group, &annotations, clips.len() + 1),
                    group,
                    Anchor::Layout,
                ));
            }
            if total >= MAX_SUGGESTIONS {
                break;
            }
        }
    }
    let mut warnings = Vec::new();
    let mut used_names = std::collections::HashSet::new();
    for (index, clip) in clips.iter_mut().enumerate() {
        if !used_names.insert(clip.name.to_lowercase()) {
            clip.name = format!("Sequência {}", index + 1);
        }
    }
    let count: usize = clips.iter().map(|clip| clip.frames.len()).sum();
    if count <= 1 {
        warnings.push(
            "Uma região contínua foi encontrada. Ajuste o fundo ou marque os quadros na folha."
                .into(),
        );
    }
    if count > 255 {
        warnings.push(format!(
            "{count} quadros sugeridos. Selecione clipes com até 255 quadros por importação."
        ));
    }
    if clips
        .iter()
        .any(|clip| clip.frames.iter().any(|r| r.width > 64 || r.height > 64))
    {
        warnings.push("As poses maiores que a célula de 64 px serão ajustadas com uma escala proporcional comum.".into());
    }
    if matte.mode == "keep" {
        warnings.push("Fundo incerto. Confira a máscara ou revise os recortes manualmente.".into());
    }
    (
        Analysis {
            clips,
            annotations,
            empty,
            background: matte.mode,
            warnings,
        },
        preview,
    )
}

pub(super) fn materialize(
    image: &RgbaImage,
    selection: &Selection,
) -> Result<(Vec<RgbaImage>, Vec<u32>), String> {
    let frame_count: usize = selection.clips.iter().map(|clip| clip.frames.len()).sum();
    if !(1..=255).contains(&frame_count)
        || selection.ignore.len() > 512
        || selection.clips.iter().any(|clip| {
            clip.frames.is_empty()
                || !(1..=60).contains(&clip.fps)
                || clip.name.trim().is_empty()
                || clip.name.chars().count() > 64
                || clip.name.chars().any(char::is_control)
        })
        || selection
            .ignore
            .iter()
            .chain(selection.clips.iter().flat_map(|clip| &clip.frames))
            .any(|area| !area.inside(image))
    {
        return Err(
            "Revise nomes, FPS e recortes da folha. Cada importação aceita de 1 a 255 quadros."
                .into(),
        );
    }
    let mut matte = matte(image, selection.background);
    for &area in &selection.ignore {
        remove(&mut matte.visible, image.width(), area);
    }
    let dimensions: Vec<_> = selection
        .clips
        .iter()
        .map(|clip| {
            let (width, height, top, bottom) =
                clip.frames
                    .iter()
                    .fold((1, 1, image.height(), 0), |(w, h, top, bottom), area| {
                        (
                            w.max(area.width),
                            h.max(area.height),
                            top.min(area.y),
                            bottom.max(area.bottom()),
                        )
                    });
            let span = bottom - top;
            let layout = matches!(clip.anchor, Anchor::Layout) && span <= height * 2;
            (
                width,
                if layout { span } else { height },
                layout.then_some(top),
            )
        })
        .collect();
    let (max_w, max_h) = dimensions
        .iter()
        .fold((1, 1), |(w, h), &(width, height, _)| {
            (w.max(width), h.max(height))
        });
    let scale = (64.0 / max_w.max(max_h) as f64).min(1.0);
    let scaled = |value: u32| (value as f64 * scale).round() as u32;
    let fw = scaled(max_w).max(1);
    let fh = scaled(max_h).max(1);
    let mut frames = Vec::with_capacity(frame_count);
    let mut delays = Vec::with_capacity(frame_count);
    for (clip, (_, height, top)) in selection.clips.iter().zip(dimensions) {
        for area in &clip.frames {
            let w = scaled(area.width).max(1);
            let h = scaled(area.height).max(1);
            let dx = (fw - w) / 2;
            let dy = match (clip.anchor, top) {
                (Anchor::Center, _) => (fh - h) / 2,
                (Anchor::Layout, Some(top)) => {
                    (fh - scaled(height) + scaled(area.y - top)).min(fh - h)
                }
                _ => fh - h,
            };
            let mut frame = RgbaImage::new(fw, fh);
            for y in 0..h {
                let sy = area.y + y * area.height / h;
                for x in 0..w {
                    let sx = area.x + x * area.width / w;
                    if matte.visible[(sy * image.width() + sx) as usize] {
                        frame.put_pixel(dx + x, dy + y, *image.get_pixel(sx, sy));
                    }
                }
            }
            frames.push(frame);
            delays.push((1000 + clip.fps / 2) / clip.fps);
        }
    }
    Ok((frames, delays))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fill(image: &mut RgbaImage, area: Rect, color: [u8; 4]) {
        for y in area.y..area.bottom() {
            for x in area.x..area.right() {
                image.put_pixel(x, y, Rgba(color));
            }
        }
    }

    #[test]
    fn matches_xadrez_phase_and_preserves_sprite_pixels() {
        let colors = [[231, 195, 117, 255], [239, 223, 172, 255]];
        let mut image = RgbaImage::from_fn(100, 96, |x, y| {
            Rgba(colors[(((x + 4) / 16 + (y + 3) / 16) % 2) as usize])
        });
        let poses = [
            rect(11, 9, 29, 37),
            rect(57, 12, 76, 37),
            rect(12, 56, 31, 82),
            rect(58, 54, 77, 80),
        ];
        for area in poses {
            fill(&mut image, area, [32, 65, 179, 255]);
        }
        let (proposal, preview) = analyze(&image, Background::Auto, false);
        assert_eq!(proposal.background, "checker");
        assert_eq!(
            proposal
                .clips
                .iter()
                .map(|clip| clip.frames.len())
                .collect::<Vec<_>>(),
            [2, 2]
        );
        assert_eq!(proposal.clips[0].frames, poses[..2]);
        assert_eq!(preview.get_pixel(9, 9)[3], 0);
        assert_eq!(*preview.get_pixel(20, 20), Rgba([32, 65, 179, 255]));
    }

    #[test]
    fn retains_a_white_flash_surrounded_by_its_outline_and_the_source_offsets() {
        let mut image = RgbaImage::from_pixel(75, 38, Rgba([255, 255, 255, 255]));
        let first = rect(5, 4, 19, 28);
        let second = rect(40, 10, 57, 26);
        for area in [first, second] {
            fill(&mut image, area, [210, 31, 8, 255]);
        }
        fill(&mut image, rect(8, 9, 15, 20), [255, 255, 255, 255]);
        let (analysis, preview) = analyze(&image, Background::Auto, false);
        assert_eq!(analysis.background, "uniform");
        assert_eq!(preview.get_pixel(8, 10)[3], 255);
        assert_eq!(preview.get_pixel(22, 10)[3], 0);
        let selection = Selection {
            clips: vec![make_clip(
                "Feixe".into(),
                vec![first, second],
                Anchor::Layout,
            )],
            background: Background::Auto,
            ignore: Vec::new(),
        };
        let (frames, delays) = materialize(&image, &selection).unwrap();
        assert_eq!(delays, [100, 100]);
        assert_eq!(frames[0].dimensions(), frames[1].dimensions());
        assert_eq!(frames[1].get_pixel(0, 5)[3], 0);
        assert_eq!(frames[1].get_pixel(0, 6)[3], 255);
        assert_eq!(frames[0].get_pixel(4, 6), &Rgba([255, 255, 255, 255]));
    }

    #[test]
    fn splits_same_row_at_a_structural_gutter_and_keeps_empty_cell_as_an_option() {
        let mut image = RgbaImage::from_pixel(165, 59, Rgba([255, 255, 255, 255]));
        for y in [0, 31] {
            for x in [0, 26, 52, 108, 134] {
                fill(&mut image, rect(x, y, x + 23, y + 26), [62, 71, 83, 255]);
                if x != 26 {
                    fill(
                        &mut image,
                        rect(x + 5, y + 6, x + 15, y + 20),
                        [204, 68, 51, 255],
                    );
                }
            }
        }
        let (proposal, _) = analyze(&image, Background::Auto, false);
        assert_eq!(proposal.background, "cells");
        assert_eq!(proposal.empty.len(), 2);
        assert_eq!(proposal.clips.len(), 4);
        let selection = Selection {
            clips: vec![make_clip(
                "Pausa".into(),
                vec![proposal.clips[0].frames[0], proposal.empty[0]],
                Anchor::Layout,
            )],
            background: Background::Auto,
            ignore: Vec::new(),
        };
        let (frames, _) = materialize(&image, &selection).unwrap();
        assert!(frames[1].pixels().all(|p| p[3] == 0));
    }

    #[test]
    fn reads_dashed_boxes_separately_from_a_static_pose() {
        let mut image = RgbaImage::from_pixel(171, 162, Rgba([255, 255, 255, 255]));
        fill(&mut image, rect(75, 5, 94, 31), [109, 82, 38, 255]);
        for y in [48, 103] {
            for x in [5, 47, 89, 131] {
                for dx in 0..35 {
                    if dx % 6 < 4 {
                        for dy in [0, 46] {
                            image.put_pixel(x + dx, y + dy, Rgba([176, 176, 176, 255]));
                        }
                    }
                }
                for dy in 0..47 {
                    if dy % 6 < 4 {
                        for dx in [0, 34] {
                            image.put_pixel(x + dx, y + dy, Rgba([176, 176, 176, 255]));
                        }
                    }
                }
                fill(
                    &mut image,
                    rect(x + 10, y + 12, x + 22, y + 36),
                    [106, 77, 55, 255],
                );
            }
        }
        let (proposal, _) = analyze(&image, Background::Auto, false);
        assert_eq!(
            proposal.clips.len(),
            2,
            "fundo reconhecido: {}",
            proposal.background
        );
        assert_eq!(proposal.clips[0].frames.len(), 1);
        assert_eq!(proposal.clips[1].frames.len(), 8);
    }
}
