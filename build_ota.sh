#!/bin/bash
set -e
mkdir -p /Users/ajay/Desktop/EmoBot/emobot-video/fw
ARDUINO_DIRECTORIES_DATA="$HOME/Library/Arduino15" \
ARDUINO_DIRECTORIES_USER="$HOME/Documents/Arduino" \
arduino-cli compile --output-dir /Users/ajay/Desktop/EmoBot/emobot-video/fw \
  --fqbn "esp32:esp32:esp32s3:FlashSize=16M,FlashMode=dio,PartitionScheme=esp_sr_16,PSRAM=opi,CDCOnBoot=default" \
  /Users/ajay/Desktop/EmoBot/EmoBot_v2
ls -lh /Users/ajay/Desktop/EmoBot/emobot-video/fw/EmoBot_v2.ino.bin
