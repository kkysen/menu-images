# /// script
# requires-python = ">=3.11,<3.12"
# dependencies = ["numpy==2.4.6", "onnx==1.24.0", "pillow==13.0.0", "torch==2.5.1"]
# ///
"""Regenerate the optional script classifier with `uv run scripts/train-alphabets.py`.

Train only on synthetic lines made from the public catalog.
Reserve one font and a sixth of the distinct names of each script for validation.
The app and the browser tests need only the exported weights.
"""

from __future__ import annotations

import random
import re
from functools import lru_cache
from pathlib import Path
from urllib.parse import quote
from urllib.request import urlopen

import numpy as np
import torch
from numpy.typing import NDArray
from PIL import Image, ImageDraw, ImageFilter, ImageFont, features
from torch import nn

BASE = Path(__file__).resolve().parent.parent
FONTS = BASE / ".scratch" / "script-fonts"
REVISION = "ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9"
FILES = {
    "notosans": "NotoSans[wdth,wght].ttf",
    "notoserif": "NotoSerif[wdth,wght].ttf",
    "caveat": "Caveat[wght].ttf",
    "dancingscript": "DancingScript[wght].ttf",
    "notosanssc": "NotoSansSC[wght].ttf",
    "notoserifjp": "NotoSerifJP[wght].ttf",
    "zenmarugothic": "ZenMaruGothic-Regular.ttf",
    "nanumgothic": "NanumGothic-Regular.ttf",
    "notoserifkr": "NotoSerifKR[wght].ttf",
    "gowundodum": "GowunDodum-Regular.ttf",
    "notosansarabic": "NotoSansArabic[wdth,wght].ttf",
    "notonaskharabic": "NotoNaskhArabic[wght].ttf",
    "amiri": "Amiri-Regular.ttf",
    "ptsans": "PT_Sans-Web-Regular.ttf",
    "roboto": "Roboto[wdth,wght].ttf",
    "notosansdevanagari": "NotoSansDevanagari[wdth,wght].ttf",
    "hind": "Hind-Regular.ttf",
    "notoserifdevanagari": "NotoSerifDevanagari[wdth,wght].ttf",
    "notosanstamil": "NotoSansTamil[wdth,wght].ttf",
    "muktamalar": "MuktaMalar-Regular.ttf",
    "notoseriftamil": "NotoSerifTamil[wdth,wght].ttf",
    "notosanstelugu": "NotoSansTelugu[wdth,wght].ttf",
    "mandali": "Mandali-Regular.ttf",
    "notoseriftelugu": "NotoSerifTelugu[wght].ttf",
    "notosansthai": "NotoSansThai[wdth,wght].ttf",
    "sarabun": "Sarabun-Regular.ttf",
    "notoserifthai": "NotoSerifThai[wdth,wght].ttf",
}

# The output order must match `src/scriptHints.ts`.
SCRIPTS = {
    "latin": ("A-Za-z", ["notosans", "notoserif", "caveat", "dancingscript"]),
    "chinese-japanese": (
        "\u3041-\u30ff\u4e00-\u9fff",
        ["notosanssc", "notoserifjp", "zenmarugothic"],
    ),
    "korean": ("\uac00-\ud7a3", ["nanumgothic", "notoserifkr", "gowundodum"]),
    "thai": ("\u0e01-\u0e4e", ["notosansthai", "sarabun", "notoserifthai"]),
    "cyrillic": ("\u0400-\u04ff", ["notosans", "notoserif", "ptsans"]),
    "arabic": ("\u0620-\u064a", ["notosansarabic", "notonaskharabic", "amiri"]),
    "devanagari": (
        "\u0900-\u0963",
        ["notosansdevanagari", "hind", "notoserifdevanagari"],
    ),
    "greek": ("\u0370-\u03ff", ["notosans", "notoserif", "roboto"]),
    "tamil": ("\u0b80-\u0bff", ["notosanstamil", "muktamalar", "notoseriftamil"]),
    "telugu": ("\u0c00-\u0c7f", ["notosanstelugu", "mandali", "notoseriftelugu"]),
}


def download_fonts() -> None:
    FONTS.mkdir(parents=True, exist_ok=True)
    for family, filename in FILES.items():
        path = FONTS / f"{family}.ttf"
        if path.exists():
            continue
        url = f"https://raw.githubusercontent.com/google/fonts/{REVISION}/ofl/{family}/{quote(filename)}"
        with (
            urlopen(url, timeout=60) as response,
            path.with_suffix(".part").open("wb") as out,
        ):
            while chunk := response.read(65536):
                out.write(chunk)
        path.with_suffix(".part").replace(path)


def read_names() -> list[list[str]]:
    names: list[list[str]] = [[] for _ in SCRIPTS]
    patterns = [
        re.compile(f"[{characters}]{{2,24}}") for characters, _ in SCRIPTS.values()
    ]
    with (BASE / "data/dishes.tsv").open(encoding="utf8") as catalog:
        for line in catalog:
            for word in line.rstrip().split("\t")[7:]:
                if not word:
                    continue
                for index, pattern in enumerate(patterns):
                    if pattern.fullmatch(word):
                        names[index].append(word)
                        break
    for words in names:
        words[:] = dict.fromkeys(words)
        random.shuffle(words)
    return names


@lru_cache(maxsize=32)
def typeface(family: str, weight: int) -> ImageFont.FreeTypeFont:
    font = ImageFont.truetype(str(FONTS / (family + ".ttf")), size=46)
    try:
        axes = font.get_variation_axes()
    except OSError:
        return font
    values: list[float] = []
    for axis in axes:
        value = weight if axis["name"] == b"Weight" else axis["default"]
        if value is None:
            raise ValueError(f"Missing default for {axis['name']} in {family}")
        values.append(value)
    font.set_variation_by_axes(values)
    return font


def render(words: list[str], fonts: list[str]) -> NDArray[np.uint8]:
    name = random.choice(words)
    if len(name) < 5 and random.random() < 0.65:
        name += " " + random.choice(words)
    if random.random() < 0.3:
        name = name.upper()
    if random.random() < 0.3:
        name = name.title()
    if random.random() < 0.15:
        name += " " + str(random.randint(5, 60))
    font = typeface(random.choice(fonts), random.choice([400, 400, 600]))
    x, y, r, b = font.getbbox(name)
    image = Image.new("L", (max(1, round(r - x)), max(1, round(b - y))))
    ImageDraw.Draw(image).text((-x, -y), name, 255, font=font)
    image = image.crop(image.getbbox())
    height = random.randrange(19, 32)
    width = max(
        10, round(height * image.width / image.height * random.uniform(0.75, 1.3))
    )
    image = image.resize((width, height), Image.Resampling.BILINEAR)
    frame = Image.new("L", (width + random.randrange(2, 20), 32))
    frame.paste(
        image,
        (random.randrange(frame.width - width + 1), random.randrange(33 - height)),
    )
    if random.random() < 0.35:
        frame = frame.rotate(random.uniform(-4, 4), resample=Image.Resampling.BILINEAR)
    if random.random() < 0.2:
        frame = frame.filter(ImageFilter.MaxFilter(3))
    if random.random() < 0.65:
        frame = frame.filter(ImageFilter.GaussianBlur(random.uniform(0.1, 1.05)))
    a = np.asarray(frame, dtype=np.uint8)
    if a.shape[1] < 128:
        a = np.tile(a, (1, (127 + frame.width) // frame.width))
    offset = random.randint(0, a.shape[1] - 128)
    return a[:, offset : offset + 128]


def generate(
    names: list[list[str]], n: int, validation: bool
) -> tuple[torch.Tensor, torch.Tensor]:
    x = np.empty((n * len(SCRIPTS), 32, 128), dtype=np.uint8)
    for index, (_, families) in enumerate(SCRIPTS.values()):
        words = names[index]
        split = max(1, len(words) // 6)
        group = words[:split] if validation else words[split:]
        fonts = families[-1:] if validation else families[:-1]
        for i in range(n):
            x[n * index + i] = render(group, fonts)
        typeface.cache_clear()
    return torch.from_numpy(x)[:, None], torch.arange(len(SCRIPTS)).repeat_interleave(n)


def network() -> nn.Sequential:
    layers: list[nn.Module] = []
    channels = 1
    for output, step in [(12, 1), (16, 2), (24, 2), (32, 2), (48, 1)]:
        layers += [
            nn.Conv2d(channels, output, 3, stride=step, padding=1, bias=False),
            nn.BatchNorm2d(output),
            nn.ReLU(),
        ]
        channels = output
    return nn.Sequential(
        *layers,
        nn.AdaptiveAvgPool2d(1),
        nn.Flatten(),
        nn.Linear(channels, len(SCRIPTS)),
    )


def normalize(batch: torch.Tensor, train: bool) -> torch.Tensor:
    x = batch.float() / 255.0
    if train:
        x = x + torch.randn_like(x) * (torch.rand((len(x), 1, 1, 1)) * 0.08)
    x = (x - x.mean((2, 3), keepdim=True)) / x.std(
        (2, 3), correction=0, keepdim=True
    ).clamp_min(0.05)
    if train:
        x[torch.rand(len(x)) < 0.5] *= -1
    return x


def run() -> None:
    if not features.check("raqm"):
        raise RuntimeError(
            "Pillow needs complex text layout support to render these scripts"
        )
    random.seed(41)
    torch.manual_seed(41)
    torch.set_num_threads(3)
    torch.set_num_interop_threads(1)
    download_fonts()
    names = read_names()
    print("Rendering training and validation menus", flush=True)
    x, y = generate(names, 1400, False)
    vx, vy = generate(names, 140, True)
    epochs = 20
    model = network()
    nn.utils.convert_conv2d_weight_memory_format(model, torch.channels_last)
    optimizer = torch.optim.AdamW(model.parameters(), lr=0.003)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, epochs)
    best = 0.0
    for epoch in range(epochs):
        model.train()
        for indices in torch.randperm(len(x)).split(80):
            batch = normalize(x[indices], True).contiguous(
                memory_format=torch.channels_last
            )
            loss = nn.functional.cross_entropy(
                model(batch), y[indices], label_smoothing=0.02
            )
            optimizer.zero_grad()
            loss.backward()
            optimizer.step()
        scheduler.step()
        model.eval()
        with torch.no_grad():
            scores = torch.cat([model(normalize(z, False)) for z in vx.split(100)])
            accuracy = (scores.argmax(1) == vy).float().mean().item()
            top2 = (scores.topk(2).indices == vy[:, None]).any(1).float().mean().item()
            print(
                f"Epoch {epoch + 1}, first choice {accuracy:.1%}, first two {top2:.1%}",
                flush=True,
            )
            if accuracy > best:
                best = accuracy
                torch.onnx.export(
                    model,
                    (vx[:1].float(),),
                    BASE / "data/alphabets.onnx",
                    input_names=["lines"],
                    output_names=["scores"],
                    opset_version=17,
                    dynamic_axes={"lines": {0: "batch"}, "scores": {0: "batch"}},
                )


if __name__ == "__main__":
    run()
