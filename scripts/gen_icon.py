from PIL import Image, ImageDraw

S = 1024
BG = (11, 11, 12, 255)
CREAM = (243, 237, 228, 255)
GOLD = (201, 162, 39, 255)

img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# rounded square background
d.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.22), fill=BG)

# vertical reel frame: cream outline, the "phone screen" the reel lives in
pad = int(S * 0.24)
top = int(S * 0.16)
bot = int(S * 0.84)
d.rounded_rectangle([pad, top, S - pad, bot], radius=int(S * 0.11), outline=CREAM, width=int(S * 0.055))

# gold accent bar: the beat line
bar_y = int(S * 0.60)
d.rounded_rectangle([int(S * 0.36), bar_y, int(S * 0.64), bar_y + int(S * 0.055)], radius=int(S * 0.028), fill=GOLD)

# small cream hook block above the bar
d.rounded_rectangle([int(S * 0.40), int(S * 0.32), int(S * 0.60), int(S * 0.32) + int(S * 0.05)], radius=int(S * 0.025), fill=CREAM)

img.save('/workspace/fatareena/app/build/icon-1024.png')
sizes = [256, 128, 64, 48, 32, 16]
img.save('/workspace/fatareena/app/build/icon.ico', sizes=[(s, s) for s in sizes])
print('icon ok', sizes)
