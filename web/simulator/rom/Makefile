# The test ROM of the NetCart simulator. Needs libdragon (branch preview) in N64_INST.
BUILD_DIR = build
include $(N64_INST)/include/n64.mk
N64_CFLAGS += -I../../../driver

all: netcart_demo.z64
	python3 ../../../driver/netcart_tag.py $< "NetCart Demo"

$(BUILD_DIR)/netcart.o: ../../../driver/netcart.c
	@mkdir -p $(BUILD_DIR)
	$(CC) -c $(CFLAGS) $(N64_CFLAGS) -o $@ $<

filesystem/title.font64: FiraMonoBold.ttf
	@mkdir -p filesystem
	$(N64_MKFONT) --size 26 --range 20-5F -o filesystem $< && mv filesystem/FiraMonoBold.font64 $@
filesystem/text.font64: FiraMonoBold.ttf
	@mkdir -p filesystem
	$(N64_MKFONT) --size 12 --range 20-7F -o filesystem $< && mv filesystem/FiraMonoBold.font64 $@
.NOTPARALLEL:

$(BUILD_DIR)/netcart_demo.dfs: filesystem/title.font64 filesystem/text.font64
$(BUILD_DIR)/netcart_demo.elf: $(BUILD_DIR)/main.o $(BUILD_DIR)/netcart.o

netcart_demo.z64: N64_ROM_TITLE="NetCart Demo"
netcart_demo.z64: $(BUILD_DIR)/netcart_demo.dfs

clean:
	rm -rf $(BUILD_DIR) filesystem netcart_demo.z64

-include $(wildcard $(BUILD_DIR)/*.d)
.PHONY: all clean
