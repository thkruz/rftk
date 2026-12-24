/*
 * Records what librtlsdr's tuner_r82xx.c writes to the tuner and to the GPIO registers, for the register-trace test of
 * RtlsdrWebusbSource (test/rtlsdr-blog-v4.test.ts). The tuner code is the unchanged reference file, linked with the
 * simulated chip below, which answers like FakeRtl in the tests. This is not evidence from a real stick.
 *
 *   git clone https://github.com/rtlsdrblog/rtl-sdr-blog && git -C rtl-sdr-blog checkout 81c394da3c97542734d16899d8b34c2fb62d76ba
 *   gcc -I rtl-sdr-blog/include trace.c rtl-sdr-blog/src/tuner_r82xx.c -o trace && ./trace > traces.txt
 *
 * Output: "= model vcoFineTune" starts a session, "> step" a call, "w reg bytes" is an I2C write, "g reg byte" a GPIO one.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 * The body of rtlsdr_set_bias_tee_gpio follows librtlsdr.c (GPL-2.0-or-later, (C) 2012-2014 Steve Markgraf, 2012 Dimitri Stolnikov).
 */
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "rtlsdr_i2c.h"
#include "tuner_r82xx.h"

static const char *product;
static int vco;
static uint8_t gpo, gpoe, gpd;

int rtlsdr_check_dongle_model(void *dev, char *manufacturer, char *name) {
	(void)dev;
	return product && !strcmp(manufacturer, "RTLSDRBlog") && !strcmp(name, product);
}
int rtlsdr_i2c_write_fn(void *dev, uint8_t addr, uint8_t *buf, int len) {
	(void)dev; (void)addr;
	printf("w");
	for (int i = 0; i < len; i++) printf(" %02x", buf[i]);
	printf("\n");
	return len;
}
int rtlsdr_i2c_read_fn(void *dev, uint8_t addr, uint8_t *buf, int len) {
	(void)dev; (void)addr;
	const uint8_t truth[5] = {0x69, 0x00, 0x40, 0x00, (uint8_t)(vco << 4 | 0x08)};
	for (int i = 0; i < len; i++) {
		uint8_t v = truth[i], out = 0;
		if (i) for (int b = 0; b < 8; b++) out |= ((v >> b) & 1) << (7 - b);
		buf[i] = i ? out : v;
	}
	return len;
}
int rtlsdr_set_bias_tee_gpio(void *dev, int gpio, int on) {
	(void)dev;
	uint8_t bit = 1 << gpio;
	gpd &= ~bit;  printf("g 3004 %02x\n", gpd);
	gpoe |= bit;  printf("g 3003 %02x\n", gpoe);
	gpo = on ? gpo | bit : gpo & ~bit;
	printf("g 3001 %02x\n", gpo);
	return 0;
}

static void session(const char *name, const char *usbProduct, enum r82xx_chip chip, int fine, const uint32_t *hz, int n) {
	struct r82xx_config cfg = {0};
	struct r82xx_priv priv = {0};
	product = usbProduct;
	vco = fine;
	gpo = gpoe = 0;
	gpd = 0xff;
	cfg.i2c_addr = chip == CHIP_R828D ? 0x74 : 0x34;
	cfg.xtal = 28800000;
	cfg.rafael_chip = chip;
	cfg.max_i2c_msg_len = 8;
	priv.cfg = &cfg;
	printf("= %s %d\n> init\n", name, fine);
	r82xx_init(&priv);
	/* rtlsdr_set_sample_rate: the bandwidth, then the frequency again */
	printf("> bandwidth 2048000\n");
	r82xx_set_bandwidth(&priv, 2048000, 2048000);
	for (int i = 0; i < n; i++) {
		printf("> tune %u\n", hz[i]);
		r82xx_set_freq(&priv, hz[i]);
		if (i == 0) {
			printf("> gain 207\n");
			r82xx_set_gain(&priv, 1, 207);
		}
	}
}

int main(void) {
	/* Both sides of every limit, and back over each band change */
	const uint32_t wide[] = {500000, 2200000, 2200001, 7200000, 14200000, 28799999, 28800000, 28800001, 50125000, 84999999, 85000000,
		112000000, 112000001, 144390000, 171999999, 172000000, 242000000, 242000001, 249999999, 250000000, 446000000,
		1090000000, 1766000000, 7200000, 446000000, 144390000, 14200000, 162475000};
	const uint32_t usual[] = {24000000, 100000000, 446000000, 1090000000, 1766000000};
	for (int fine = 0; fine < 4; fine++) {
		session("r820t", NULL, CHIP_R820T, fine, usual, sizeof usual / sizeof *usual);
		session("blog-v4", "Blog V4", CHIP_R828D, fine, wide, sizeof wide / sizeof *wide);
		session("blog-v4l", "Blog V4L", CHIP_R820T, fine, wide, sizeof wide / sizeof *wide);
	}
	return 0;
}
